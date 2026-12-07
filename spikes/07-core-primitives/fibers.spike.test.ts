import { describe, it, expect } from "vitest"
import { Deferred, Effect, Exit, Fiber, FiberHandle, FiberSet, Scope } from "effect"

const settle = Effect.forEach([1, 2, 3, 4, 5, 6], () => Effect.yieldNow, { discard: true })

describe("SPK-07-18/19 FiberSet / FiberHandle background-fiber ownership", () => {
  it("SPK-07-18: closing the owning scope (plugin removal) interrupts every FiberSet fiber and AWAITS their finalizers; a fiber failure is surfaced by FiberSet.join", async () => {
    const log: string[] = []
    await Effect.runPromise(Effect.gen(function* () {
      const scope = yield* Scope.make()
      const set = yield* FiberSet.make().pipe(Scope.provide(scope))
      const bg = (n: string) => Effect.never.pipe(Effect.onInterrupt(() => Effect.sleep(5).pipe(Effect.andThen(Effect.sync(() => void log.push(`fin:${n}`))))))
      yield* FiberSet.run(set, bg("a")); yield* FiberSet.run(set, bg("b"))
      yield* settle
      expect(yield* FiberSet.size(set)).toBe(2)
      yield* Scope.close(scope, Exit.void)
      log.push("scope-closed")
    }))
    expect(log.slice(0, 2).sort()).toEqual(["fin:a", "fin:b"])
    expect(log[2]).toBe("scope-closed")
    // failure propagation
    const exit = await Effect.runPromiseExit(Effect.scoped(Effect.gen(function* () {
      const set = yield* FiberSet.make<never, string>()
      yield* FiberSet.run(set, Effect.fail("bg-crash"))
      yield* FiberSet.join(set)
    })))
    expect(Exit.isFailure(exit)).toBe(true)
  })

  it("SPK-07-19: FiberHandle.run replaces: previous fiber is interrupted silently (join not failed, finalizer runs); onlyIfMissing keeps the old one; scope close interrupts the current", async () => {
    const log: string[] = []
    await Effect.runPromise(Effect.gen(function* () {
      const scope = yield* Scope.make()
      const h = yield* FiberHandle.make<never, never>().pipe(Scope.provide(scope))
      const bg = (n: string) => Effect.never.pipe(Effect.onInterrupt(() => Effect.sync(() => void log.push(`fin:${n}`))))
      yield* FiberHandle.run(h, bg("v1")); yield* settle
      const f2 = yield* FiberHandle.run(h, bg("v2")); yield* settle
      expect(log).toEqual(["fin:v1"])
      yield* FiberHandle.run(h, bg("v3"), { onlyIfMissing: true }); yield* settle
      expect(log).toEqual(["fin:v1"]) // v3 was not started
      expect(f2.pollUnsafe()).toBeUndefined()
      yield* Scope.close(scope, Exit.void)
      expect(log).toEqual(["fin:v1", "fin:v2"])
    }))
  })
})
