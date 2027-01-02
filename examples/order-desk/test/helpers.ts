import { Effect, References, Schema } from "effect"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { desk } from "../src/desk.ts"

/** An empty directory that is gone once the scope closes. */
export const directory = Effect.acquireRelease(
  Effect.sync(() => mkdtempSync(join(tmpdir(), "order-desk-"))),
  (path) => Effect.sync(() => { rmSync(path, { recursive: true }) })
)
export interface Answer { readonly status: number; readonly body: unknown }
/** The desk at a port of its own, and a way to ask it over HTTP. */
export const opened = (directory: string) => Effect.map(desk({ directory, port: 0 }), ({ host, url }) => ({
  host,
  ask: (method: "GET" | "PUT" | "POST", path: string, body?: unknown) => Effect.promise(async (): Promise<Answer> => {
    const response = await fetch(url + path, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) })
    return { status: response.status, body: Schema.decodeUnknownSync(Schema.Json)(await response.json()) }
  })
}))
export const run = <A, E>(test: Effect.Effect<A, E, import("effect").Scope.Scope>) => () =>
  Effect.runPromise(Effect.scoped(test).pipe(Effect.provideService(References.MinimumLogLevel, "Error")))
/** Asks until the answer is as it should be: for what happens after the request that causes it. */
export const until = <A>(ask: Effect.Effect<A>, isSo: (answer: A) => boolean): Effect.Effect<A> =>
  Effect.timeout(Effect.repeat(ask, { until: isSo }), "5 seconds").pipe(Effect.orDie)
