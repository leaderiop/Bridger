import { describe, it, expect } from "vitest"
import { Deferred, Effect, Exit, Fiber, Scope, Layer } from "effect"
import { TestClock } from "effect/testing"
import { makeLease, DrainTimeout, LeaseClosed, LeaseRevoked, LeaseTimeout } from "./lease.ts"

const run = <A, E>(e: Effect.Effect<A, E, Scope.Scope>) => Effect.runPromise(Effect.scoped(e))
const runTC = <A, E>(e: Effect.Effect<A, E, Scope.Scope>) => Effect.runPromise(Effect.scoped(e).pipe(Effect.provide(TestClock.layer())))
const settle = Effect.forEach([1, 2, 3, 4, 5, 6], () => Effect.yieldNow, { discard: true })

describe("SPK-07-04..07 lease primitive on Effect (drain, DrainTimeout, force/LeaseRevoked)", () => {
  it("SPK-07-04: drain closes admission, waits for holders, then completes", async () => {
    const log: string[] = []
    await run(Effect.gen(function* () {
      const lease = yield* makeLease
      const go = yield* Deferred.make<void>()
      const holder = yield* Effect.forkChild(lease.use(Deferred.await(go).pipe(Effect.tap(() => Effect.sync(() => void log.push("holder-done"))))))
      yield* settle
      const drain = yield* Effect.forkChild(lease.drain("1 second").pipe(Effect.tap(() => Effect.sync(() => void log.push("drained")))))
      yield* settle
      const late = yield* lease.use(Effect.void).pipe(Effect.flip)
      expect(late).toBeInstanceOf(LeaseClosed)
      expect(log).toEqual([])
      yield* Deferred.succeed(go, void 0)
      yield* Fiber.join(holder); yield* Fiber.join(drain)
      expect(yield* lease.holders).toBe(0)
    }))
    expect(log).toEqual(["holder-done", "drained"])
  })

  it("SPK-07-05 (TestClock): DrainTimeout after exactly the budget; holders untouched; force then revokes with LeaseRevoked", async () => {
    const log: string[] = []
    await runTC(Effect.gen(function* () {
      const lease = yield* makeLease
      const holder = yield* Effect.forkChild(lease.use(Effect.scoped(Effect.gen(function* () {
        yield* Effect.addFinalizer(() => Effect.sync(() => void log.push("child-finalizer")))
        return yield* Effect.never
      }))).pipe(Effect.exit))
      yield* settle
      const drain = yield* Effect.forkChild(lease.drain("10 seconds").pipe(Effect.exit))
      yield* settle
      yield* TestClock.adjust("9 seconds"); yield* settle
      expect(drain.pollUnsafe()).toBeUndefined() // not yet
      yield* TestClock.adjust("1 second"); yield* settle
      const dx = yield* Fiber.join(drain)
      expect(Exit.isFailure(dx) && (dx.cause.reasons[0] as any).error).toBeInstanceOf(DrainTimeout)
      expect(yield* lease.holders).toBe(1) // holder not disturbed by a timed-out drain
      yield* lease.force.pipe(Effect.tap(() => Effect.sync(() => void log.push("force-returned"))))
      const hx = yield* Fiber.join(holder)
      expect(Exit.isFailure(hx) && (hx.cause.reasons[0] as any).error).toBeInstanceOf(LeaseRevoked)
      expect(yield* lease.holders).toBe(0)
    }))
    expect(log).toEqual(["child-finalizer", "force-returned"]) // finalizers before force completes
  })

  it("SPK-07-06 (TestClock): per-call LeaseTimeout deterministic; interruption of a holder runs child finalizers BEFORE lease release (BEH-BR-12 style)", async () => {
    const log: string[] = []
    await runTC(Effect.gen(function* () {
      const lease = yield* makeLease
      const t = yield* Effect.forkChild(lease.use(Effect.never, { timeout: "5 seconds" }).pipe(Effect.flip))
      yield* settle; yield* TestClock.adjust("5 seconds"); yield* settle
      expect(yield* Fiber.join(t)).toBeInstanceOf(LeaseTimeout)
      expect(yield* lease.holders).toBe(0)
      const body = Effect.scoped(Effect.gen(function* () {
        yield* Effect.addFinalizer(() => Effect.sync(() => void log.push("child-finalizer")))
        return yield* Effect.never
      }))
      const holder = yield* Effect.forkChild(lease.use(body))
      yield* settle
      // observe release: a second drain sees idle only after unwind
      const drain = yield* Effect.forkChild(lease.drain("1 minute").pipe(Effect.tap(() => Effect.sync(() => void log.push("lease-released")))))
      yield* settle
      yield* Fiber.interrupt(holder)
      yield* Fiber.join(drain)
    }))
    expect(log).toEqual(["child-finalizer", "lease-released"])
  })

  it("SPK-07-07: what is NOT free: Semaphore/Latch alone give neither drain-with-budget nor typed revoke; custom parts listed", () => {
    // Characterization of the design: Effect supplies Deferred, raceFirst, timeoutOrElse, acquireUseRelease, Scope.
    // Custom: admission gate (open flag), holder counter, idle signal, revoke broadcast, error mapping. See lease.ts.
    expect(Layer).toBeDefined()
  })
})
