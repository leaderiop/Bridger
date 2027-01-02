import { Bridger, Plugin } from "@bridger/core"
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer"
import { Context, Effect, Layer, Schema } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { createServer } from "node:http"
import { Changes } from "../changes.ts"
import { Web } from "../contracts.ts"
import { digestOf } from "../digest.ts"
import { customerRoutes } from "../http.ts"
import { operatorRoutes } from "../operators.ts"

export const web = Plugin.define({
  id: "desk/web",
  requires: [Bridger.Host, Changes],
  provides: { web: Web },
  config: Schema.Struct({ port: Schema.Int }),
  meta: { version: "1.0.0", digest: await digestOf(import.meta.url) }
}, Effect.fnUntraced(function* ({ config: { port } }) {
  const host = yield* Bridger.Host, changes = yield* Changes, { afterPublish } = yield* Plugin.Runtime
  // For this computer alone: nobody checks who a request is from.
  // A connection that stays open without a request would hold up the stop for as long.
  const server = NodeHttpServer.layer(() => createServer({ keepAliveTimeout: 500 }), { host: "127.0.0.1", port, gracefulShutdownTimeout: "5 seconds" })
  const context = yield* Layer.build(HttpRouter.serve(Layer.merge(customerRoutes(host), operatorRoutes(host, changes)), { disableLogger: true, disableListenLog: true }).pipe(Layer.provideMerge(server)))
  const url = HttpServer.formatAddress(Context.get(context, HttpServer.HttpServer).address)
  yield* afterPublish(Effect.logInfo(`the order desk is at ${url}`))
  return { web: { url } }
}))
