import { describe, it, expect } from "vitest"
import { Context, Effect, Exit, Layer, ManagedRuntime, Scope } from "effect"

class Db extends Context.Service<Db, { id: number }>()("Db") {}
class Api extends Context.Service<Api, { db: number }>()("Api") {}
class Other extends Context.Service<Other, { db: number }>()("Other") {}

const mkDb = (log: string[]) => {
  let n = 0
  return Layer.effect(Db, Effect.acquireRelease(Effect.sync(() => { log.push("db-up"); return { id: ++n } }), () => Effect.sync(() => void log.push("db-down"))))
}

describe("SPK-07-14..17 Layer memoization, fresh activation, ManagedRuntime, independent scope", () => {
  it("SPK-07-14: a layer shared by two dependents is built once; Layer.fresh builds a new instance; provideMerge keeps the provider in the output", async () => {
    const log: string[] = []
    const db = mkDb(log)
    const api = Layer.effect(Api, Effect.map(Db, (d) => ({ db: d.id })))
    const other = Layer.effect(Other, Effect.map(Db, (d) => ({ db: d.id })))
    const shared = Layer.merge(api, other).pipe(Layer.provide(db))
    const ctx = await Effect.runPromise(Effect.scoped(Layer.build(shared)))
    expect([Context.get(ctx, Api).db, Context.get(ctx, Other).db]).toEqual([1, 1])
    expect(log).toEqual(["db-up", "db-down"])
    log.length = 0
    const fresh = Layer.merge(api.pipe(Layer.provide(db)), other.pipe(Layer.provide(Layer.fresh(db))))
    const c2 = await Effect.runPromise(Effect.scoped(Layer.build(fresh)))
    expect(log.filter((l) => l === "db-up").length).toBe(2)
    expect(Context.get(c2, Api).db).not.toBe(Context.get(c2, Other).db)
    const pm = await Effect.runPromise(Effect.scoped(Layer.build(api.pipe(Layer.provideMerge(mkDb([]))))))
    expect(Context.get(pm, Db).id).toBe(1) // provideMerge exposes Db AND Api
    expect(Context.get(pm, Api).db).toBe(1)
  })

  it("SPK-07-15: memo map scope: the same Layer object across two activations shares one build when the MemoMap is shared (refcounted release); a fresh MemoMap per activation (Layer.build default) never shares", async () => {
    const log: string[] = []
    const db = mkDb(log)
    await Effect.runPromise(Effect.gen(function* () {
      // default Layer.build: fresh memo map per call = per activation
      const a = yield* Scope.make(), b = yield* Scope.make()
      const ca = yield* Layer.buildWithScope(db, a), cb = yield* Layer.buildWithScope(db, b)
      expect([Context.get(ca, Db).id, Context.get(cb, Db).id]).toEqual([1, 2])
      yield* Scope.close(a, Exit.void); yield* Scope.close(b, Exit.void)
      log.length = 0
      // shared memo map
      const memo = yield* Layer.makeMemoMap
      const s1 = yield* Scope.make(), s2 = yield* Scope.make()
      const c1 = yield* Layer.buildWithMemoMap(db, memo, s1), c2 = yield* Layer.buildWithMemoMap(db, memo, s2)
      expect(Context.get(c1, Db).id).toBe(Context.get(c2, Db).id)
      yield* Scope.close(s1, Exit.void)
      expect(log).toEqual(["db-up"]) // still alive: s2 holds it
      yield* Scope.close(s2, Exit.void)
      expect(log).toEqual(["db-up", "db-down"])
    }))
  })

  it("SPK-07-16: ManagedRuntime caches a FAILED layer build (acquire runs once, every run fails the same); dispose releases a good layer; runs after dispose fail", async () => {
    let tries = 0
    const bad = Layer.effect(Db, Effect.sync(() => { tries++ }).pipe(Effect.andThen(Effect.fail("boom" as const))))
    const rt = ManagedRuntime.make(bad)
    const r1 = await rt.runPromiseExit(Db), r2 = await rt.runPromiseExit(Db)
    expect(Exit.isFailure(r1) && Exit.isFailure(r2)).toBe(true)
    expect(tries).toBe(1) // failure is sticky: a plugin retry needs a NEW ManagedRuntime/scope
    const log: string[] = []
    const good = ManagedRuntime.make(mkDb(log))
    expect(await good.runPromise(Effect.map(Db, (d) => d.id))).toBe(1)
    await good.dispose()
    expect(log).toEqual(["db-up", "db-down"])
    const after = await good.runPromiseExit(Db)
    expect(Exit.isFailure(after) && (after.cause.reasons[0] as any)._tag).toBe("Die") // 'ManagedRuntime disposed' is a defect, not a typed error
    expect(log).toEqual(["db-up", "db-down"]) // not rebuilt
  })

  it("SPK-07-17: a layer built inside its own Scope is deactivated independently; another activation's scope is unaffected", async () => {
    const log: string[] = []
    const mk = (n: string) => Layer.effectDiscard(Effect.acquireRelease(Effect.sync(() => void log.push(`up:${n}`)), () => Effect.sync(() => void log.push(`down:${n}`))))
    await Effect.runPromise(Effect.gen(function* () {
      const pa = yield* Scope.make(), pb = yield* Scope.make()
      yield* Layer.buildWithScope(mk("A"), pa); yield* Layer.buildWithScope(mk("B"), pb)
      yield* Scope.close(pa, Exit.void)
      log.push("A-deactivated")
      yield* Scope.close(pb, Exit.void)
    }))
    expect(log).toEqual(["up:A", "up:B", "down:A", "A-deactivated", "down:B"])
  })
})
