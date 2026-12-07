// Minimal runtime-route design: ONE static catch-all route dispatching into a mutable registry of per-plugin HttpApis.
import { Effect, Exit, Layer, Ref, Scope } from "effect"
import { HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http"
import { HttpApi, HttpApiBuilder, OpenApi } from "effect/http-api"

type HttpEffect = Effect.Effect<HttpServerResponse.HttpServerResponse, unknown, HttpServerRequest.HttpServerRequest | Scope.Scope>
export interface Entry { readonly api: HttpApi.HttpApi<any, any>; readonly app: HttpEffect; readonly scope: Scope.Closeable; inflight: number }

export const makeRegistry = Effect.gen(function*() {
  const ref = yield* Ref.make(new Map<string, Entry>())
  /** Mount a plugin API under /plugins/<id>/** (the API's groups must carry that prefix themselves). */
  const mount = <E>(id: string, api: HttpApi.HttpApi<any, any>, handlers: Layer.Layer<any, E, any>) =>
    Effect.gen(function*() {
      const scope = yield* Scope.make()
      const appLayer = HttpApiBuilder.layer(api).pipe(Layer.provide(handlers as Layer.Layer<any, E, never>), Layer.provide(HttpServer.layerServices))
      const app = yield* HttpRouter.toHttpEffect(appLayer as any).pipe(Scope.provide(scope)) as Effect.Effect<HttpEffect, E>
      const entry: Entry = { api, app, scope, inflight: 0 }
      const old = (yield* Ref.get(ref)).get(id)
      yield* Ref.update(ref, (m) => new Map(m).set(id, entry))
      if (old) yield* drain(old)
    }) as Effect.Effect<void, E>
  const drain = (e: Entry) => Effect.gen(function*() {
    // shortcut: polling drain, no timeout; use a Latch/Deferred + timeout in product code
    while (e.inflight > 0) yield* Effect.sleep(5)
    yield* Scope.close(e.scope, Exit.void)
  })
  const unmount = (id: string) => Effect.gen(function*() {
    const e = (yield* Ref.get(ref)).get(id)
    if (!e) return false
    yield* Ref.update(ref, (m) => { const n = new Map(m); n.delete(id); return n })
    yield* drain(e)
    return true
  })
  const dispatch = Effect.gen(function*() {
    const req = yield* HttpServerRequest.HttpServerRequest
    const parts = req.url.split("?")[0].split("/")
    if (parts[1] === "openapi.json") return yield* HttpServerResponse.json(yield* mergedDoc)
    const e = parts[1] === "plugins" ? (yield* Ref.get(ref)).get(parts[2]) : undefined
    if (!e) return HttpServerResponse.empty({ status: 404 })
    e.inflight++
    return yield* e.app.pipe(Effect.ensuring(Effect.sync(() => { e.inflight-- })))
  })
  // Live merged OpenAPI: regenerated per request from the registry, so it is never stale.
  const mergedDoc = Effect.gen(function*() {
    const m = yield* Ref.get(ref)
    const docs = [...m.values()].map((e) => OpenApi.fromApi(e.api) as any)
    return { openapi: "3.1.0", info: { title: "host", version: "1" }, paths: Object.assign({}, ...docs.map((d) => d.paths)) }
  })
  const routes = HttpRouter.add("*", "/*", dispatch)
  return { mount, unmount, routes, mergedDoc, size: Ref.get(ref).pipe(Effect.map((m) => m.size)) }
})
