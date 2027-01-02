import { Effect, References, Schema, type Scope } from "effect"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DESK } from "../src/changes.ts"
import { desk } from "../src/desk.ts"

/** For what a test does to the host itself: the gate lets the application through. */
export const asDesk = { context: { actor: DESK } }

/** An empty directory that is gone once the scope closes. */
export const directory = Effect.acquireRelease(
  Effect.sync(() => mkdtempSync(join(tmpdir(), "order-desk-"))),
  (path) => Effect.sync(() => { rmSync(path, { recursive: true }) })
)
export interface Answer { readonly status: number; readonly body: unknown }
/** The desk at a port of its own, and a way to ask it over HTTP. */
export const opened = (directory: string) => Effect.map(desk({ directory, port: 0 }), ({ host, ledger, url }) => ({
  host, ledger,
  /** `by`: a user, or "ada/task-7" for an agent of ada. */
  ask: (method: "GET" | "PUT" | "POST", path: string, body?: unknown, by?: string) => Effect.promise(async (signal): Promise<Answer> => {
    const [user, agent] = by?.split("/") ?? []
    const headers = { "content-type": "application/json", ...(user !== undefined && { "x-user": user }), ...(agent !== undefined && { "x-agent": agent }) }
    const response = await fetch(url + path, { method, headers, signal, ...(body !== undefined && { body: JSON.stringify(body) }) })
    return { status: response.status, body: Schema.decodeUnknownSync(Schema.Json)(await response.json()) }
  })
}))
export const run = <A, E>(test: Effect.Effect<A, E, Scope.Scope>) => () =>
  Effect.runPromise(Effect.scoped(test).pipe(Effect.provideService(References.MinimumLogLevel, "Error")))
/** Asks until the answer is as it should be: for what happens after the request that causes it. */
export const until = <A, E>(ask: Effect.Effect<A, E>, isSo: (answer: A) => boolean): Effect.Effect<A> =>
  Effect.timeout(Effect.repeat(ask, { until: isSo }), "5 seconds").pipe(Effect.orDie)
