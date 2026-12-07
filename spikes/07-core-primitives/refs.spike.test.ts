import { describe, it, expect } from "vitest"
import { Deferred, Effect, Exit, Fiber, LayerMap, Layer, Context, RcMap, RcRef, Scope, ScopedRef } from "effect"

const res = (log: string[], name: string) =>
  Effect.acquireRelease(Effect.sync(() => (log.push(`acquire:${name}`), name)), () => Effect.sync(() => void log.push(`release:${name}`)))

describe("SPK-07-01/02/03 ref-counted resources vs Bridger leases", () => {
  it("SPK-07-01: ScopedRef.set releases the old scope immediately; a reader still holding the old value is NOT waited for", async () => {
    const log: string[] = []
    await Effect.runPromise(Effect.scoped(Effect.gen(function* () {
      const ref = yield* ScopedRef.fromAcquire(res(log, "A"))
      const readerHasA = yield* Deferred.make<void>()
      const readerMayFinish = yield* Deferred.make<void>()
      const reader = yield* Effect.forkChild(Effect.gen(function* () {
        const v = yield* ScopedRef.get(ref)
        log.push(`reader-got:${v}`)
        yield* Deferred.succeed(readerHasA, void 0)
        yield* Deferred.await(readerMayFinish)
        log.push(`reader-done-using:${v}`)
      }))
      yield* Deferred.await(readerHasA)
      yield* ScopedRef.set(ref, res(log, "B")) // returns while reader still "uses" A
      log.push("set-returned")
      yield* Deferred.succeed(readerMayFinish, void 0)
      yield* Fiber.join(reader)
      expect(yield* ScopedRef.get(ref)).toBe("B")
    })))
    // new value is acquired BEFORE the old is released (make-before-break), release does not wait for reader
    expect(log).toEqual(["acquire:A", "reader-got:A", "acquire:B", "release:A", "set-returned", "reader-done-using:A", "release:B"])
  })

  it("SPK-07-02: RcRef: invalidate waits for the last borrower scope; closing the RcRef scope revokes under borrowers (no drain)", async () => {
    const log: string[] = []
    await Effect.runPromise(Effect.gen(function* () {
      // (a) invalidate with a live borrower: release deferred until the borrower's scope closes
      const owner = yield* Scope.make()
      const ref = yield* RcRef.make({ acquire: res(log, "R1") }).pipe(Scope.provide(owner))
      const borrower = yield* Scope.make()
      yield* RcRef.get(ref).pipe(Scope.provide(borrower))
      yield* RcRef.invalidate(ref)
      log.push("invalidated")
      yield* Scope.close(borrower, Exit.void)
      log.push("borrower-closed")
      // (b) closing the owner while a borrower is still inside: resource released regardless
      const ref2 = yield* RcRef.make({ acquire: res(log, "R2") }).pipe(Scope.provide(owner))
      const b2 = yield* Scope.make()
      yield* RcRef.get(ref2).pipe(Scope.provide(b2))
      yield* Scope.close(owner, Exit.void)
      log.push("owner-closed-borrower-still-open")
      yield* Scope.close(b2, Exit.void)
    }))
    expect(log).toEqual(["acquire:R1", "invalidated", "release:R1", "borrower-closed",
      "acquire:R2", "release:R2", "owner-closed-borrower-still-open"])
  })

  it("SPK-07-03: RcMap and LayerMap: invalidate/ttl never interrupt borrowers; owner close releases under them", async () => {
    const log: string[] = []
    await Effect.runPromise(Effect.gen(function* () {
      const owner = yield* Scope.make()
      const m = yield* RcMap.make({ lookup: (k: string) => res(log, k) }).pipe(Scope.provide(owner))
      const b = yield* Scope.make()
      yield* RcMap.get(m, "p1").pipe(Scope.provide(b))
      yield* RcMap.invalidate(m, "p1")
      log.push("rcmap-invalidated")
      yield* Scope.close(b, Exit.void)
      log.push("rcmap-borrower-closed")
      class Svc extends Context.Service<Svc, { n: string }>()("Svc") {}
      const lm = yield* LayerMap.make((k: string) => Layer.effect(Svc, res(log, `L-${k}`).pipe(Effect.map((n) => ({ n }))))).pipe(Scope.provide(owner))
      const b2 = yield* Scope.make()
      const ctx = yield* lm.get("t1").pipe(Layer.build, Scope.provide(b2))
      expect(Context.get(ctx, Svc).n).toBe("L-t1")
      yield* Scope.close(owner, Exit.void)
      log.push("owner-closed-layermap-borrower-open")
      yield* Scope.close(b2, Exit.void)
    }))
    expect(log).toEqual(["acquire:p1", "rcmap-invalidated", "release:p1", "rcmap-borrower-closed",
      "acquire:L-t1", "release:L-t1", "owner-closed-layermap-borrower-open"])
  })
})
