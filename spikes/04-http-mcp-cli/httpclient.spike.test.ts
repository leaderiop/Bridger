import { describe, it, expect } from "vitest"
import { Effect, Layer, Schedule } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { CircuitBreaker, RateLimiter } from "effect/persistence"
import { startServer } from "./helpers.ts"

/** server whose behaviour per hit number is scripted; records hit timestamps and incoming headers */
const scripted = (script: (n: number) => Effect.Effect<HttpServerResponse.HttpServerResponse>) => {
  const hits: Array<{ t: number; headers: Record<string, string> }> = []
  const layer = HttpRouter.add("GET", "/x", Effect.gen(function*() {
    const req = yield* HttpServerRequest.HttpServerRequest
    hits.push({ t: Date.now(), headers: { ...req.headers } as any })
    return yield* script(hits.length)
  }))
  return { hits, layer }
}
const infra = Layer.mergeAll(
  FetchHttpClient.layer,
  RateLimiter.layer.pipe(Layer.provide(RateLimiter.layerStoreMemory)),
  CircuitBreaker.layer({ tripPolicy: CircuitBreaker.consecutive(3), openDuration: "10 seconds" }).pipe(Layer.provide(CircuitBreaker.layerStoreMemory()))
)
const run = <A>(e: Effect.Effect<A, any, any>) => Effect.runPromise(Effect.scoped(e.pipe(Effect.provide(infra))) as Effect.Effect<A>)
const status = (n: number, extra: Record<string, string> = {}) => Effect.succeed(HttpServerResponse.empty({ status: n, headers: extra }))

describe("HttpClient resilience", () => {
  it("SPK-04-05a: retryTransient retries 503 and Retry-After sets the minimum delay", async () => {
    const srv = scripted((n) => n === 1 ? status(503, { "retry-after": "1" }) : status(200))
    const out = await run(Effect.gen(function*() {
      const s = yield* startServer(srv.layer)
      const client = (yield* HttpClient.HttpClient).pipe(HttpClient.retryTransient({ times: 3, schedule: Schedule.exponential("1 millis") }))
      const t0 = Date.now()
      const res = yield* client.get(s.url + "/x")
      yield* s.close
      return { status: res.status, ms: Date.now() - t0 }
    }))
    console.log("retry-after", out, srv.hits.length)
    expect(out.status).toBe(200)
    expect(srv.hits.length).toBe(2)
    expect(out.ms).toBeGreaterThanOrEqual(950)
  })

  it("SPK-04-05b: withRateLimiter retries 429 UNBOUNDEDLY unless times is set", async () => {
    const unbounded = scripted(() => status(429))
    const bounded = scripted(() => status(429))
    const r = await run(Effect.gen(function*() {
      const limiter = yield* RateLimiter.RateLimiter
      const s1 = yield* startServer(unbounded.layer)
      const s2 = yield* startServer(bounded.layer)
      const base = yield* HttpClient.HttpClient
      const opts = { limiter, window: "1 seconds" as const, limit: 1000, key: "k" }
      const u = yield* base.pipe(HttpClient.withRateLimiter(opts)).get(s1.url + "/x").pipe(Effect.timeoutOption(600))
      const b = yield* base.pipe(HttpClient.withRateLimiter({ ...opts, times: 2 })).get(s2.url + "/x").pipe(Effect.result)
      yield* Effect.all([s1.close, s2.close], { concurrency: 2 })
      return { u: u._tag, b: b._tag === "Failure" ? String((b.failure as any)._tag ?? b.failure) : "ok" }
    }))
    console.log("429", r, { unbounded: unbounded.hits.length, bounded: bounded.hits.length })
    expect(r.u).toBe("None") // never gave up within 600ms
    expect(unbounded.hits.length).toBeGreaterThan(3)
    expect(bounded.hits.length).toBe(3) // 1 + times
  })

  it("SPK-04-05c: withRateLimiter honours Retry-After on 429 before retrying", async () => {
    const srv = scripted((n) => n === 1 ? status(429, { "retry-after": "1" }) : status(200))
    const out = await run(Effect.gen(function*() {
      const limiter = yield* RateLimiter.RateLimiter
      const s = yield* startServer(srv.layer)
      const base = yield* HttpClient.HttpClient
      const t0 = Date.now()
      const res = yield* base.pipe(HttpClient.withRateLimiter({ limiter, window: "1 seconds", limit: 1000, key: "k", times: 2 })).get(s.url + "/x")
      yield* s.close
      return { status: res.status, ms: Date.now() - t0 }
    }))
    console.log("429 retry-after", out, srv.hits.length)
    expect(out.status).toBe(200)
    expect(out.ms).toBeGreaterThanOrEqual(900)
  })

  it("SPK-04-05d: ordering: breaker OUTSIDE retry (documented order) sees one outcome per call and an open circuit sends no requests; breaker INSIDE counts every attempt", async () => {
    const outside = scripted(() => status(500))
    const inside = scripted(() => status(500))
    const r = await run(Effect.gen(function*() {
      const breaker = yield* CircuitBreaker.CircuitBreaker
      const base = yield* HttpClient.HttpClient
      const s1 = yield* startServer(outside.layer)
      const s2 = yield* startServer(inside.layer)
      const retry: any = HttpClient.retryTransient({ times: 2, schedule: Schedule.exponential("1 millis") })
      const good: any = base.pipe(HttpClient.filterStatusOk, retry, HttpClient.withCircuitBreaker({ breaker, key: "outside" }))
      const bad: any = base.pipe(HttpClient.filterStatusOk, HttpClient.withCircuitBreaker({ breaker, key: "inside" }), retry)
      const callsOutside: string[] = []
      for (let i = 0; i < 6; i++) callsOutside.push(yield* good.get(s1.url + "/x").pipe(Effect.match({ onFailure: (e: any) => e._tag ?? e.reason?._tag ?? "err", onSuccess: () => "ok" })))
      const callsInside: string[] = []
      for (let i = 0; i < 3; i++) callsInside.push(yield* bad.get(s2.url + "/x").pipe(Effect.match({ onFailure: (e: any) => e._tag ?? e.reason?._tag ?? "err", onSuccess: () => "ok" })))
      yield* Effect.all([s1.close, s2.close])
      return { callsOutside, callsInside }
    }))
    console.log("ordering", r, { outsideHits: outside.hits.length, insideHits: inside.hits.length })
    // outside: 3 calls x (1+2 attempts) = 9 hits trip the breaker after 3 consecutive failed calls... then circuit open => no more hits
    expect(outside.hits.length).toBeLessThan(6 * 3)
    // inside: breaker trips after 3 failed ATTEMPTS inside one logical call
    expect(inside.hits.length).toBeLessThanOrEqual(3)
  })

  it("SPK-04-05e: per-attempt timeout (HttpClient.timeout before retryTransient) retries a hung attempt", async () => {
    const srv = scripted((n) => n < 3 ? Effect.sleep(2000).pipe(Effect.andThen(status(200))) : status(200))
    const out = await run(Effect.gen(function*() {
      const s = yield* startServer(srv.layer, undefined, 0, { gracefulShutdownTimeout: 50 })
      const client = (yield* HttpClient.HttpClient).pipe(HttpClient.timeout("150 millis"), HttpClient.retryTransient({ times: 3, schedule: Schedule.spaced("10 millis") }))
      const t0 = Date.now()
      const res = yield* client.get(s.url + "/x")
      const ms = Date.now() - t0
      yield* s.close
      return { status: res.status, ms }
    }))
    console.log("timeout per attempt", out, srv.hits.length)
    expect(out.status).toBe(200)
    expect(srv.hits.length).toBe(3)
    expect(out.ms).toBeLessThan(1500)
  })
})
