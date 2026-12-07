import { describe, it, expect } from "vitest"
import { Context, Effect, Layer, Redacted, Schema } from "effect"
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiError, HttpApiGroup, HttpApiMiddleware, HttpApiSecurity, OpenApi } from "effect/http-api"
import { startServer } from "./helpers.ts"

export class Principal extends Context.Service<Principal, { readonly id: string; readonly tenant: string }>()("bridger/Principal") {}
export class Unauthorized extends Schema.TaggedError<Unauthorized>()("Unauthorized", { message: Schema.String }, { httpApiStatus: 401 }) {}
export class Auth extends HttpApiMiddleware.Service<Auth, { provides: Principal; requires: never }>()("bridger/Auth", {
  security: { bearer: HttpApiSecurity.bearer },
  error: Unauthorized
}) {}
export class Teapot extends HttpApiError.Problem<Teapot>()("Teapot", { type: "https://bridger.dev/probs/teapot", status: 418, title: "I am a teapot" }, { reason: Schema.String }) {}

export const OrdersGroup = HttpApiGroup.make("orders").add(
  HttpApiEndpoint.get("whoami", "/whoami", { success: Schema.Struct({ id: Schema.String, tenant: Schema.String }) }),
  HttpApiEndpoint.get("missing", "/missing", { success: Schema.String, error: HttpApiError.NotFound }),
  HttpApiEndpoint.get("tea", "/tea", { success: Schema.String, error: Teapot }),
  HttpApiEndpoint.post("create", "/orders", { payload: Schema.Struct({ qty: Schema.Number }), success: Schema.Struct({ qty: Schema.Number }) })
).middleware(Auth)

export const Api = HttpApi.make("bridger").add(OrdersGroup).annotateMerge(OpenApi.annotations({ title: "Bridger", version: "1.2.3", description: "spike" }))

export const AuthLive = Layer.succeed(Auth, Auth.of({
  bearer: (effect, { credential }) => {
    const t = Redacted.value(credential)
    if (!t.startsWith("tok-")) return Effect.fail(new Unauthorized({ message: "bad token" }))
    return Effect.provideService(effect, Principal, { id: t, tenant: "acme" })
  }
}))
export const OrdersLive = HttpApiBuilder.group(Api, "orders", (h) =>
  Effect.succeed(h
    .handle("whoami", () => Effect.service(Principal).pipe(Effect.map((p) => ({ id: p.id, tenant: p.tenant }))))
    .handle("missing", () => Effect.fail(new HttpApiError.NotFound()))
    .handle("tea", () => Effect.fail(new Teapot({ reason: "short and stout" })))
    .handle("create", ({ payload }) => Effect.succeed(payload))))

export const apiLayer = HttpApiBuilder.layer(Api, { openapiPath: "/openapi.json" }).pipe(Layer.provide(OrdersLive), Layer.provide(AuthLive))

describe("HttpApi security, errors, OpenAPI", () => {
  it("SPK-04-01: bearer middleware provides Principal to handlers; unauthenticated call fails with the declared error", async () => {
    const s = await Effect.runPromise(startServer(apiLayer))
    try {
      const ok = await fetch(s.url + "/whoami", { headers: { authorization: "Bearer tok-1" } })
      if (ok.status !== 200) console.log("500 body", await ok.text())
      expect(ok.status).toBe(200)
      expect(await ok.json()).toEqual({ id: "tok-1", tenant: "acme" })
      const none = await fetch(s.url + "/whoami")
      const noneBody = await none.json()
      console.log("no-header", none.status, noneBody)
      expect(none.status).toBe(401)
      const bad = await fetch(s.url + "/whoami", { headers: { authorization: "Bearer nope" } })
      expect(bad.status).toBe(401)
      expect(await bad.json()).toEqual({ _tag: "Unauthorized", message: "bad token" })
    } finally { await Effect.runPromise(s.close) }
  })

  it("SPK-04-03a: error status mapping: HttpApiError.NotFound, Problem (RFC 9457), schema-decode failure", async () => {
    const s = await Effect.runPromise(startServer(apiLayer))
    try {
      const h = { authorization: "Bearer tok-1" }
      const nf = await fetch(s.url + "/missing", { headers: h })
      console.log("notfound", nf.status, nf.headers.get("content-type"), await nf.text())
      expect(nf.status).toBe(404)
      const tea = await fetch(s.url + "/tea", { headers: h })
      const teaBody = await tea.text()
      console.log("problem", tea.status, tea.headers.get("content-type"), teaBody)
      expect(tea.status).toBe(418)
      expect(tea.headers.get("content-type")).toContain("application/problem+json")
      const bad = await fetch(s.url + "/orders", { method: "POST", headers: { ...h, "content-type": "application/json" }, body: JSON.stringify({ qty: "x" }) })
      const badBody = await bad.text()
      console.log("decode failure", bad.status, bad.headers.get("content-type"), badBody)
      expect(bad.status).toBe(400)
      const unknown = await fetch(s.url + "/nothing", { headers: h })
      console.log("unknown route", unknown.status, await unknown.text())
      expect(unknown.status).toBe(404)
    } finally { await Effect.runPromise(s.close) }
  })

  it("SPK-04-03b: OpenAPI document: version, annotations, securitySchemes, error responses", async () => {
    const spec: any = OpenApi.fromApi(Api)
    console.log(JSON.stringify({ openapi: spec.openapi, info: spec.info, sec: spec.components.securitySchemes, paths: Object.keys(spec.paths), tea: spec.paths["/tea"].get.responses && Object.keys(spec.paths["/tea"].get.responses), whoami: spec.paths["/whoami"].get }, null, 1))
    expect(spec.openapi).toBe("3.1.0")
    expect(spec.info.title).toBe("Bridger")
    expect(spec.info.version).toBe("1.2.3")
    expect(Object.values(spec.components.securitySchemes).some((x: any) => x.type === "http" && String(x.scheme).toLowerCase() === "bearer")).toBe(true)
    // served doc equals generated doc
    const s = await Effect.runPromise(startServer(apiLayer))
    try {
      const served: any = await (await fetch(s.url + "/openapi.json")).json()
      expect(served.openapi).toBe("3.1.0")
      expect(Object.keys(served.paths).sort()).toEqual(Object.keys(spec.paths).sort())
    } finally { await Effect.runPromise(s.close) }
  })
})
