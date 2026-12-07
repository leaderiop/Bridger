// @ts-nocheck -- spike: loose typing around Effect layer plumbing; behaviour is what is asserted
import { describe, it, expect } from "vitest"
import { Effect, Exit, Layer } from "effect"
import { RateLimiter, CircuitBreaker } from "effect/persistence"

const rl = Layer.provide(RateLimiter.layer, RateLimiter.layerStoreMemory)
const cb = (o: Partial<Parameters<typeof CircuitBreaker.layer>[0]> = {}) =>
  Layer.provide(CircuitBreaker.layer({ tripPolicy: CircuitBreaker.consecutive(2), openDuration: "300 millis", ...o }), CircuitBreaker.layerStoreMemory())

describe("SPK-02-07 RateLimiter", () => {
  it("fixed-window: tokens consumed, onExceeded fail rejects; window resets; separate keys isolated", () => Effect.runPromise(Effect.gen(function*() {
    const r = yield* RateLimiter.RateLimiter
    const c = (key: string, tokens = 1) => r.consume({ key, limit: 3, window: "400 millis", algorithm: "fixed-window", onExceeded: "fail", tokens })
    expect((yield* c("a", 2)).remaining).toBe(1)
    expect(Exit.isFailure(yield* Effect.exit(c("a", 2)))).toBe(true) // 2 > remaining 1
    expect((yield* c("b", 3)).remaining).toBe(0) // other key untouched
    yield* Effect.sleep("450 millis")
    expect((yield* c("a", 3)).remaining).toBe(0)
  }).pipe(Effect.provide(rl))))

  it("budget reserve/commit GAP: consume is charge-on-call; no refund/commit/reserve API to settle estimated vs actual cost", () => Effect.runPromise(Effect.gen(function*() {
    const r = yield* RateLimiter.RateLimiter
    expect(Object.keys(r).filter((k) => !k.startsWith("~")).sort()).toEqual(["adaptiveConsume", "adaptiveFeedback", "consume"]) // adaptiveFeedback learns server 429 limits, not actual-cost settlement
    // an over-estimate cannot be given back: reserve 3 (limit 3), actual use 1, 2 tokens are lost for the window
    yield* r.consume({ key: "tenant-llm", limit: 3, window: "10 seconds", tokens: 3, onExceeded: "fail" })
    const again = yield* Effect.exit(r.consume({ key: "tenant-llm", limit: 3, window: "10 seconds", tokens: 1, onExceeded: "fail" }))
    expect(Exit.isFailure(again)).toBe(true)
  }).pipe(Effect.provide(rl))))

  it("only stores: memory and Redis. No SQL / pg store; store is a Context service so a custom one is possible (bridger-code)", () => {
    const names = Object.keys(RateLimiter).filter((k) => /^(layerStore|makeStore)/.test(k)).sort()
    expect(names).toEqual(["layerStoreMemory", "layerStoreRedis", "layerStoreRedisConfig", "makeStoreRedis"])
  })

  it("memory store is per-process: two layers (two replicas) each grant the full limit", () => Effect.runPromise(Effect.gen(function*() {
    const mk = Effect.provide(Effect.gen(function*() { return yield* RateLimiter.RateLimiter }), rl)
    const [a, b] = [yield* mk, yield* mk]
    const o = { key: "k", limit: 1, window: "10 seconds", onExceeded: "fail" as const }
    yield* a.consume(o)
    yield* b.consume(o) // granted too => effective global limit = N x limit
    expect(Exit.isFailure(yield* Effect.exit(a.consume(o)))).toBe(true)
  })))
})

describe("SPK-02-07 CircuitBreaker", () => {
  it("consecutive(2): trips after 2 failures, rejects fast while open, half-open probe closes on success", () => Effect.runPromise(Effect.gen(function*() {
    const b = yield* CircuitBreaker.CircuitBreaker
    const fail = b.execute(Effect.fail("x"), { key: "provider" })
    yield* Effect.exit(fail); yield* Effect.exit(fail)
    const st = yield* b.state("provider")
    expect(st._tag === undefined ? "" : String(st._tag).toLowerCase()).toContain("open")
    let ran = 0
    const rej = yield* Effect.exit(b.execute(Effect.sync(() => { ran++ }), { key: "provider" }))
    expect(Exit.isFailure(rej)).toBe(true)
    expect(ran).toBe(0)
    yield* Effect.sleep("350 millis")
    yield* b.execute(Effect.void, { key: "provider" }) // probe
    expect(String((yield* b.state("provider"))._tag).toLowerCase()).toContain("closed")
    // per-key isolation
    expect(String((yield* b.state("other"))._tag).toLowerCase()).toContain("closed")
  }).pipe(Effect.scoped, Effect.provide(cb()))))

  it("only stores: memory and Redis; state is per-process with memory (no distributed breaker without Redis)", () => {
    const names = Object.keys(CircuitBreaker).filter((k) => /^layerStore/.test(k)).sort()
    expect(names).toEqual(["layerStoreMemory", "layerStoreRedis", "layerStoreRedisConfig"])
  })
})
