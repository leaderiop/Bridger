// @ts-nocheck -- awthaq's .d.ts resolve their own effect@4.1.2 types: type-level dual copy (see RESULT.md SPK-09-02)
// SPK-09-21 .. 24: Bridger identity needs (ERP-IDENTITY.md) vs the awthaq plugins; API keys / service accounts for plugins and remote hosts.
import "./effect-copies.ts"
import { describe, expect, it } from "vitest"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"
import * as HttpApi from "effect/http-api/HttpApi"
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder"
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint"
import * as HttpApiGroup from "effect/http-api/HttpApiGroup"
import * as NodeCrypto from "@effect/platform-node/NodeCrypto"
import { Api } from "../../../awthaq/packages/api/lib/index.js"
import { Auth } from "../../../awthaq/packages/core/lib/index.js"
import { Password } from "../../../awthaq/packages/password/lib/index.js"
import { Jwt, JwtConfig } from "../../../awthaq/packages/jwt/lib/index.js"
import { ApiKey } from "../../../awthaq/packages/api-key/lib/index.js"
import { Organization } from "../../../awthaq/packages/organization/lib/index.js"
import { Admin } from "../../../awthaq/packages/admin/lib/index.js"
import { DeviceAuthorization } from "../../../awthaq/packages/device-authorization/lib/index.js"
import { Scim } from "../../../awthaq/packages/scim/lib/index.js"
import { ClientAddress } from "../../../awthaq/packages/ports/lib/index.js"
import { AuthHttp } from "../../../awthaq/packages/server/lib/index.js"
import { TestAuth } from "../../../awthaq/packages/test/lib/index.js"
import { csrfConfig, makeMemApp } from "./mem-harness.ts"
import { PASSWORD } from "./sql-harness.ts"

const ISS = "https://auth.bridger.test"
const apiKeyApp = () => {
  const whoami = HttpApiEndpoint.get("whoami", "/erp/whoami", { success: Schema.Struct({ kind: Schema.String, id: Schema.String, scopes: Schema.Array(Schema.String), keys: Schema.Array(Schema.String) }) })
  const group = HttpApiGroup.make("erp").add(whoami).middleware(Api.MachineAuthentication).middleware(Api.RequestContext)
  const api = HttpApi.make("auth").add(group)
  const handlers = HttpApiBuilder.group(api, "erp", (h) => h.handle("whoami", () => Effect.gen(function* () {
    const p = yield* Api.CurrentPrincipal
    return { kind: p._tag, id: p.ref.id, scopes: p.scopes ?? [], keys: Object.keys(p) }
  })))
  const erp = HttpApiBuilder.layer(api).pipe(Layer.provide(handlers), Layer.provide(AuthHttp.middlewareFor(api, { csrf: csrfConfig })), Layer.provide(Layer.mergeAll(ClientAddress.layerDirect, NodeCrypto.layer)))
  const services = Layer.mergeAll(JwtConfig.config({ issuer: ISS }), ApiKey.config({ grantableScopes: ["todo:read", "todo:write"], maxExpiresIn: Duration.days(90) }))
  return erp.pipe(Layer.provideMerge(makeMemApp(Auth.make([Password.Password, Jwt.Jwt, ApiKey.ApiKey]), services)))
}

describe("Bridger identity needs vs awthaq plugins", () => {
  it("SPK-09-21: manifest coverage: what awthaq ships for users, tenants, service accounts, device login; and what it does not have (companies, selected company, offline login)", () => {
    const built = Auth.make([Password.Password, Organization.Organization, Admin.Admin, Jwt.Jwt, ApiKey.ApiKey, DeviceAuthorization.DeviceAuthorization, Scim.Scim])
    const tables = built.manifest.plugins.flatMap((p) => p.tables)
    const groups = built.manifest.plugins.flatMap((p) => p.groups ?? [])
    void groups
    expect(tables).toEqual(expect.arrayContaining(["organization_org", "organization_membership", "apikey_key", "apikey_client", "device_authorization_grant", "admin_impersonation", "jwt_signing_key", "scim_connection"]))
    // gaps: nothing company/legal-entity shaped, no per-session selected-company, no terminal/offline credential
    for (const t of tables) { expect(t).not.toMatch(/compan|legal_entity|terminal|offline|session_context/) }
    const events = built.manifest.events.map((e) => e.tag)
    expect(events).toEqual(expect.arrayContaining(["auth.session.revoked", "auth.organization.memberRemoved", "auth.apiKey.revoked", "auth.admin.impersonationStarted"]))
  })

  it("SPK-09-22: API keys: x-api-key authenticates a machine principal carrying scopes only; rotation overlaps; revoke is immediate; no tenant/company binding exists on the key", async () => {
    await TestAuth.withApp(apiKeyApp(), { baseUrl: "http://localhost:3001" }, async (app) => {
      const ada = await app.agent()
      expect((await ada.request("POST", "/password/sign-up", { json: { email: "svc-owner@example.com", password: PASSWORD } })).status).toBe(200)
      const created = await ada.request("POST", "/api-key", { json: { name: "terminal-7", scopes: ["todo:read"], expiresInSeconds: 3600 } })
      expect(created.status).toBe(200)
      const k = await created.json()
      const secret = k.key ?? k.secret ?? k.apiKey
      expect(typeof secret).toBe("string")
      expect(Object.keys(k)).not.toEqual(expect.arrayContaining(["tenantId"]))
      expect(Object.keys(k)).not.toEqual(expect.arrayContaining(["companyId"]))
      const call = (s) => app.request("GET", "/erp/whoami", { headers: { "x-api-key": s } })
      const who = await call(secret)
      expect(who.status).toBe(200)
      const wb = await who.json()
      expect(wb.kind).toBe("ApiKey")
      expect(wb.scopes).toEqual(["todo:read"])
      expect(wb.keys).not.toContain("tenantId") // Bridger must bind tenant+company itself (own table keyed by key id)
      // scope outside grantableScopes is refused at creation
      const bad = await ada.request("POST", "/api-key", { json: { name: "x", scopes: ["root:all"] } })
      expect(bad.status).toBeGreaterThanOrEqual(400)
      // rotation: successor + predecessor both valid during grace
      const rot = await ada.request("POST", `/api-key/${k.id}/rotate`, { json: {} })
      expect(rot.status).toBe(200)
      const successor = (await rot.json())
      const s2 = successor.key ?? successor.secret ?? successor.apiKey
      expect((await call(secret)).status).toBe(200)
      expect((await call(s2)).status).toBe(200)
      // revoke: effective on the very next request (stateful check)
      expect((await ada.request("DELETE", `/api-key/${successor.id}`)).status).toBeLessThan(300)
      expect((await call(s2)).status).toBe(401)
    })
  })
})
