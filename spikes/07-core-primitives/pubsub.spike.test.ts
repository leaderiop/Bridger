import { describe, it, expect } from "vitest"
import { Cause, Effect, Fiber, PubSub, Queue, Stream, SubscriptionRef, Scope, Deferred } from "effect"

const settle = Effect.forEach([1, 2, 3, 4, 5, 6], () => Effect.yieldNow, { discard: true })

describe("SPK-07-10..13 PubSub / SubscriptionRef / Queue slow subscriber", () => {
  it("SPK-07-10: bounded PubSub suspends the publisher while a subscriber is full (one slow plugin stalls the host); dropping drops NEWEST (publish -> false); sliding drops OLDEST", async () => {
    await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
      // bounded: backpressure
      const b = yield* PubSub.bounded<number>(2)
      const sub = yield* PubSub.subscribe(b)
      yield* PubSub.publish(b, 1); yield* PubSub.publish(b, 2)
      const third = yield* Effect.forkChild(PubSub.publish(b, 3))
      yield* settle
      expect(third.pollUnsafe()).toBeUndefined() // publisher blocked
      expect(yield* PubSub.take(sub)).toBe(1)
      yield* Fiber.join(third)
      expect(yield* PubSub.takeAll(sub)).toEqual([2, 3])
      // dropping
      const d = yield* PubSub.dropping<number>(2)
      const ds = yield* PubSub.subscribe(d)
      const ok = [yield* PubSub.publish(d, 1), yield* PubSub.publish(d, 2), yield* PubSub.publish(d, 3)]
      expect(ok).toEqual([true, true, false])
      expect(yield* PubSub.takeAll(ds)).toEqual([1, 2])
      // sliding
      const s = yield* PubSub.sliding<number>(2)
      const ss = yield* PubSub.subscribe(s)
      for (const n of [1, 2, 3, 4]) yield* PubSub.publish(s, n)
      expect(yield* PubSub.takeAll(ss)).toEqual([3, 4])
    })))
  })

  it("SPK-07-11: one slow subscriber on a bounded PubSub blocks delivery to a fast one; sliding isolates them", async () => {
    await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
      const b = yield* PubSub.bounded<number>(1)
      const slow = yield* PubSub.subscribe(b)
      const fast = yield* PubSub.subscribe(b)
      yield* PubSub.publish(b, 1)
      const p2 = yield* Effect.forkChild(PubSub.publish(b, 2))
      yield* settle
      expect(p2.pollUnsafe()).toBeUndefined()
      expect(yield* PubSub.take(fast)).toBe(1) // fast frees its slot but the shared pubsub still waits on slow
      yield* settle
      expect(p2.pollUnsafe()).toBeUndefined()
      yield* PubSub.take(slow)
      yield* Fiber.join(p2)
      const s = yield* PubSub.sliding<number>(1)
      const slow2 = yield* PubSub.subscribe(s)
      const fast2 = yield* PubSub.subscribe(s)
      yield* PubSub.publish(s, 1); yield* PubSub.publish(s, 2) // never blocks
      expect(yield* PubSub.take(fast2)).toBe(2)
      expect(yield* PubSub.take(slow2)).toBe(2)
    })))
  })

  it("SPK-07-12: SubscriptionRef.changes emits current value first (replay:1), then EVERY update to a slow consumer (unbounded, not latest-wins); late subscriber sees only the latest", async () => {
    const got = await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
      const ref = yield* SubscriptionRef.make(0)
      const seen: number[] = []
      const ready = yield* Deferred.make<void>()
      const consumer = yield* Effect.forkChild(SubscriptionRef.changes(ref).pipe(
        Stream.tap((n) => (seen.length === 0 ? Deferred.succeed(ready, void 0) : Effect.void).pipe(Effect.andThen(Effect.sleep(5)), Effect.andThen(Effect.sync(() => void seen.push(n))))),
        Stream.take(5), Stream.runDrain))
      yield* Deferred.await(ready)
      for (const n of [1, 2, 3, 4]) yield* SubscriptionRef.set(ref, n) // consumer is slow (5ms per item)
      yield* Fiber.join(consumer)
      const late = yield* SubscriptionRef.changes(ref).pipe(Stream.take(1), Stream.runCollect)
      return { seen, late }
    })))
    expect(got.seen).toEqual([0, 1, 2, 3, 4])
    expect(got.late).toEqual([4])
  })

  it("SPK-07-13: Queue: bounded offer suspends, dropping offer returns false, sliding evicts oldest; Stream.fromQueue streams a snapshot feed", async () => {
    await Effect.runPromise(Effect.gen(function* () {
      const d = yield* Queue.dropping<number>(1)
      expect([yield* Queue.offer(d, 1), yield* Queue.offer(d, 2)]).toEqual([true, false])
      const s = yield* Queue.sliding<number>(2)
      for (const n of [1, 2, 3]) yield* Queue.offer(s, n)
      expect(yield* Queue.takeAll(s)).toEqual([2, 3])
      const bq = yield* Queue.bounded<number, Cause.Done>(1)
      yield* Queue.offer(bq, 1)
      const blocked = yield* Effect.forkChild(Queue.offer(bq, 2))
      yield* settle
      expect(blocked.pollUnsafe()).toBeUndefined()
      yield* Queue.take(bq); yield* Fiber.join(blocked)
      yield* Queue.end(bq)
      expect(yield* Stream.runCollect(Stream.fromQueue(bq))).toEqual([2])
    }))
  })
})
