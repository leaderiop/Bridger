import { describe, it, expect } from "vitest"
import { Effect, Exit, Scope } from "effect"

const fin = (log: string[], n: string, ms = 0) => () => (ms ? Effect.sleep(ms) : Effect.void).pipe(Effect.andThen(Effect.sync(() => void log.push(n))))

describe("SPK-07-08/09 Scope finalizer ordering", () => {
  it("SPK-07-08: sequential scope is LIFO; parallel scope runs finalizers concurrently (completion order by duration)", async () => {
    const seq: string[] = [], par: string[] = []
    await Effect.runPromise(Effect.gen(function* () {
      const s = yield* Scope.make("sequential")
      for (const n of ["a", "b", "c"]) yield* Scope.addFinalizer(s, fin(seq, n)())
      yield* Scope.close(s, Exit.void)
      const p = yield* Scope.make("parallel")
      yield* Scope.addFinalizer(p, fin(par, "slow", 30)())
      yield* Scope.addFinalizer(p, fin(par, "fast", 1)())
      yield* Scope.close(p, Exit.void)
    }))
    expect(seq).toEqual(["c", "b", "a"])
    expect(par).toEqual(["fast", "slow"])
  })

  it("SPK-07-09: Scope.fork child closes BEFORE the parent's earlier-registered finalizers; child closed alone leaves parent intact; parent fork-after-close", async () => {
    const log: string[] = []
    await Effect.runPromise(Effect.gen(function* () {
      const parent = yield* Scope.make()
      yield* Scope.addFinalizer(parent, fin(log, "parent-first-registered")())
      const child = yield* Scope.fork(parent)
      yield* Scope.addFinalizer(child, fin(log, "child")())
      yield* Scope.addFinalizer(parent, fin(log, "parent-last-registered")())
      const child2 = yield* Scope.fork(parent)
      yield* Scope.addFinalizer(child2, fin(log, "child2")())
      yield* Scope.close(child2, Exit.void) // independent close (plugin deactivation)
      log.push("--parent-close--")
      yield* Scope.close(parent, Exit.void)
    }))
    // child (forked mid-way) is closed at its registration position in the parent's LIFO order
    expect(log).toEqual(["child2", "--parent-close--", "parent-last-registered", "child", "parent-first-registered"])
  })
})
