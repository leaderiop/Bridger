import { describe, it, expect } from "vitest"
import { Cache, Effect, Fiber, PartitionedSemaphore, Request, RequestResolver, Semaphore, Stream } from "effect"
import { TestClock } from "effect/testing"

const settle = Effect.forEach([1, 2, 3, 4, 5, 6], () => Effect.yieldNow, { discard: true })

class GetUser extends Request.TaggedClass("GetUser")<{ readonly id: number }, string> {}

describe("SPK-07-20..24 Stream backpressure, RequestResolver, Semaphores", () => {
  it("SPK-07-20: Stream is pull-based (producer paused by slow consumer); Stream.buffer lets it run ahead by capacity; rechunk sets chunk sizes", async () => {
    const run = (buf: number | undefined) => Effect.runPromise(Effect.gen(function* () {
      let produced = 0
      let s = Stream.range(1, 20).pipe(Stream.rechunk(1), Stream.tap(() => Effect.sync(() => void produced++)))
      if (buf) s = Stream.buffer(s, { capacity: buf })
      const f = yield* Effect.forkChild(s.pipe(Stream.runForEach(() => Effect.never)))
      yield* Effect.sleep(20)
      yield* Fiber.interrupt(f)
      return produced
    }))
    const plain = await run(undefined), buffered = await run(4)
    expect(plain).toBeLessThanOrEqual(2)
    expect(buffered).toBeGreaterThan(plain)
    expect(buffered).toBeLessThan(20) // ran ahead by roughly the capacity, not to completion
    const chunks = await Effect.runPromise(Stream.range(1, 7).pipe(Stream.rechunk(3), Stream.chunks, Stream.map((c) => c.length), Stream.runCollect))
    expect(chunks).toEqual([3, 3, 1])
  })

  it("SPK-07-21: Effect.request batches concurrent requests into one resolver call (de-dup of equal ids is NOT implied); sequential requests are not cached", async () => {
    const batches: number[][] = []
    const resolver = RequestResolver.make<GetUser>((entries) =>
      Effect.sync(() => { batches.push(entries.map((e) => e.request.id)); }).pipe(Effect.andThen(Effect.forEach(entries, (e) => Request.succeed(e, `u${e.request.id}`), { discard: true }))))
    await Effect.runPromise(Effect.gen(function* () {
      const r = yield* Effect.forEach([1, 2, 3], (id) => Effect.request(new GetUser({ id }), resolver), { concurrency: "unbounded" })
      expect(r).toEqual(["u1", "u2", "u3"])
      yield* Effect.request(new GetUser({ id: 1 }), resolver)
    }))
    expect(batches).toEqual([[1, 2, 3], [1]])
  })

  it("SPK-07-22 (TestClock): RequestResolver.asCache without timeToLive never expires an entry (stale until invalidated); with ttl it does", async () => {
    let calls = 0
    const resolver = RequestResolver.make<GetUser>((entries) =>
      Effect.sync(() => { calls++; }).pipe(Effect.andThen(Effect.forEach(entries, (e) => Request.succeed(e, `u${e.request.id}-${calls}`), { discard: true }))))
    const out = await Effect.runPromise(Effect.gen(function* () {
      const forever = yield* RequestResolver.asCache(resolver, { capacity: 10 })
      const a = yield* Cache.get(forever, new GetUser({ id: 1 }))
      yield* TestClock.adjust("365 days")
      const b = yield* Cache.get(forever, new GetUser({ id: 1 }))
      const ttl = yield* RequestResolver.asCache(resolver, { capacity: 10, timeToLive: () => "1 minute" })
      const c = yield* Cache.get(ttl, new GetUser({ id: 1 }))
      yield* TestClock.adjust("2 minutes")
      const d = yield* Cache.get(ttl, new GetUser({ id: 1 }))
      return [a, b, c, d]
    }).pipe(Effect.provide(TestClock.layer())))
    expect(out[0]).toBe(out[1]) // no expiry after a year
    expect(out[2]).not.toBe(out[3]) // ttl expires
  })

  it("SPK-07-23: Semaphore is FIFO-fair; withPermits(n) caps concurrency", async () => {
    const order: number[] = []
    await Effect.runPromise(Effect.gen(function* () {
      const sem = yield* Semaphore.make(1)
      let active = 0, max = 0
      yield* Effect.forEach([1, 2, 3, 4], (n) => sem.withPermits(1)(Effect.gen(function* () {
        active++; max = Math.max(max, active); order.push(n); yield* Effect.sleep(1); active--
      })), { concurrency: "unbounded" })
      expect(max).toBe(1)
    }))
    expect(order).toEqual([1, 2, 3, 4])
  })

  it("SPK-07-24: PartitionedSemaphore: a noisy tenant cannot starve a quiet one (waiters served round-robin across partitions), but total permits are shared (no per-tenant cap)", async () => {
    const order: string[] = []
    await Effect.runPromise(Effect.gen(function* () {
      const ps = yield* PartitionedSemaphore.make<string>({ permits: 1 })
      const hold = yield* Effect.forkChild(PartitionedSemaphore.withPermits(ps, "noisy", 1)(Effect.sleep(20)))
      yield* settle
      const job = (t: string, n: number) => PartitionedSemaphore.withPermits(ps, t, 1)(Effect.sync(() => void order.push(`${t}${n}`)))
      const fs = []
      for (let i = 1; i <= 4; i++) fs.push(yield* Effect.forkChild(job("noisy", i)))
      fs.push(yield* Effect.forkChild(job("quiet", 1)))
      yield* Fiber.joinAll(fs); yield* Fiber.join(hold)
    }))
    // plain FIFO would give noisy1..4 then quiet1; partitioned gives quiet an early turn
    expect(order.indexOf("quiet1")).toBeLessThan(4)
  })
})
