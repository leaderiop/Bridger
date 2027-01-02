import * as NodeServices from "@effect/platform-node/NodeServices"
import { Effect, FileSystem, Layer, References, type Scope } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { DESK } from "../src/changes.ts"
import { desk } from "../src/desk.ts"

/** For what a test does to the host itself: the gate lets the application through. */
export const asDesk = { context: { actor: DESK } }

/** An empty directory that is gone once the scope closes. */
export const directory = Effect.orDie(Effect.flatMap(FileSystem.FileSystem, (fs) => fs.makeTempDirectoryScoped({ prefix: "order-desk-" })))
export interface Answer { readonly status: number; readonly body: unknown }
/** The desk at a port of its own, and a way to ask it over HTTP. */
export const opened = Effect.fnUntraced(function* (directory: string) {
  const { host, ledger, url } = yield* desk({ directory, port: 0 }), client = yield* HttpClient.HttpClient
  return {
    host, ledger,
    /** `by`: a user, or "ada/task-7" for an agent of ada. */
    ask: (method: "GET" | "PUT" | "POST", path: string, body?: unknown, by?: string): Effect.Effect<Answer> => {
      const [user, agent] = by?.split("/") ?? []
      const headers = { ...(user !== undefined && { "x-user": user }), ...(agent !== undefined && { "x-agent": agent }) }
      const request = HttpClientRequest.make(method)(url + path, { headers })
      return client.execute(body === undefined ? request : HttpClientRequest.bodyJsonUnsafe(request, body)).pipe(
        Effect.flatMap((response) => Effect.map(response.json, (body) => ({ status: response.status, body }))), Effect.orDie)
    }
  }
})
const platform = Layer.merge(NodeServices.layer, FetchHttpClient.layer)
export const run = <A, E>(test: Effect.Effect<A, E, Scope.Scope | Layer.Success<typeof platform>>) => () =>
  Effect.runPromise(Effect.scoped(test).pipe(Effect.provide(platform), Effect.provideService(References.MinimumLogLevel, "Error")))
/** Asks until the answer is as it should be: for what happens after the request that causes it. */
export const until = <A, E>(ask: Effect.Effect<A, E>, isSo: (answer: A) => boolean): Effect.Effect<A> =>
  Effect.timeout(Effect.repeat(ask, { until: isSo }), "5 seconds").pipe(Effect.orDie)
