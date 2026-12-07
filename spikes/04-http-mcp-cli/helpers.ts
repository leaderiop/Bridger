import { NodeHttpServer } from "@effect/platform-node"
import { Context, Effect, Exit, Layer, Scope } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { createServer } from "node:http"

/** Serve a route Layer on an ephemeral port; returns base url and a close effect (scope close = graceful shutdown). */
export const startServer = (routes: any, options?: Parameters<typeof HttpRouter.serve>[1], port = 0, serverOptions: Record<string, unknown> = {}) =>
  Effect.gen(function*() {
    const scope = yield* Scope.make()
    const layer = (HttpRouter.serve as any)(routes, { disableLogger: true, disableListenLog: true, ...(options as any) }).pipe(
      Layer.provideMerge(NodeHttpServer.layer(createServer, { port, ...serverOptions } as any))
    ) as Layer.Layer<HttpServer.HttpServer, any, never>
    const ctx = yield* Layer.buildWithScope(layer, scope)
    const srv = Context.get(ctx as Context.Context<HttpServer.HttpServer>, HttpServer.HttpServer)
    const addr = srv.address as { port: number }
    return { url: `http://127.0.0.1:${addr.port}`, port: addr.port, scope, close: Scope.close(scope, Exit.void) }
  })

/** Serve a raw HttpEffect (no router) – uninterruptible by default per HttpServer.serve docs. */
export const startRaw = (app: any, port = 0, serverOptions: Record<string, unknown> = {}) =>
  Effect.gen(function*() {
    const scope = yield* Scope.make()
    const layer = ((HttpServer.serve as any)(app) as Layer.Layer<any>).pipe(Layer.provideMerge(NodeHttpServer.layer(createServer, { port, ...serverOptions } as any))) as Layer.Layer<HttpServer.HttpServer, any, never>
    const ctx = yield* Layer.buildWithScope(layer, scope)
    const addr = Context.get(ctx as Context.Context<HttpServer.HttpServer>, HttpServer.HttpServer).address as { port: number }
    return { url: `http://127.0.0.1:${addr.port}`, port: addr.port, scope, close: Scope.close(scope, Exit.void) }
  })
