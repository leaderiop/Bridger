// The Effect APIs references/core relies on (ADR-BR-001). A new Effect version is adopted only when this file still
// compiles and passes against it. Ported from prototypes/effect-v4-api; the E numbers are that prototype's.
import { expect, it } from "@effect/vitest"
import { Context, Deferred, Effect, Exit, Fiber, Layer, ManagedRuntime, Option, PubSub, Schema, Scope, Stream, SubscriptionRef } from "effect"

class Alpha extends Context.Service<Alpha, { readonly a: number }>()("smoke/Alpha") {}
class Beta extends Context.Service<Beta, { readonly b: string }>()("smoke/Beta") {}

it.effect("E1: a sliding PubSub lags per subscriber and never blocks the publisher", () => Effect.scoped(Effect.gen(function* () {
  const pubsub = yield* PubSub.sliding<number>(4)
  const fast = yield* PubSub.subscribe(pubsub)
  const slow = yield* PubSub.subscribe(pubsub)
  const seen: Array<number> = []
  for (let i = 1; i <= 10; i++) {
    yield* PubSub.publish(pubsub, i)
    seen.push(...(yield* PubSub.takeUpTo(fast, 100)))
  }
  expect(seen).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  expect(Array.from(yield* PubSub.takeUpTo(slow, 100))).toEqual([7, 8, 9, 10])
})))

it.effect("E2: Layer.effectContext provides several services and releases with the build scope", () => Effect.gen(function* () {
  let released = 0
  const scope = yield* Scope.make()
  const context = yield* Layer.buildWithScope(Layer.effectContext(Effect.gen(function* () {
    yield* Effect.acquireRelease(Effect.void, () => Effect.sync(() => { released++ }))
    return Context.make(Alpha, { a: 1 }).pipe(Context.add(Beta, { b: "two" }))
  })), scope)
  expect([Context.get(context, Alpha).a, Context.get(context, Beta).b, released]).toEqual([1, "two", 0])
  yield* Scope.close(scope, Exit.void)
  expect(released).toBe(1)
}))

it("E3: ManagedRuntime.context() forces a lazy build once, and rejects when the layer fails", async () => {
  let builds = 0, released = 0
  const runtime = ManagedRuntime.make(Layer.effect(Alpha, Effect.acquireRelease(
    Effect.sync(() => ({ a: ++builds })), () => Effect.sync(() => { released++ }))))
  expect(builds).toBe(0)
  expect(Context.get(await runtime.context(), Alpha).a).toBe(1)
  await runtime.runPromise(Effect.void)
  expect(builds).toBe(1)
  await runtime.dispose()
  expect(released).toBe(1)
  const failing = ManagedRuntime.make(Layer.effect(Beta, Effect.fail("boom")))
  await expect(failing.context()).rejects.toBeDefined()
  await failing.dispose()
})

it.effect("E4: a shared MemoMap reuses a build, a fresh one rebuilds, and a host scope closes its forks", () => Effect.gen(function* () {
  let builds = 0, closed = false
  const layer = Layer.effect(Alpha, Effect.sync(() => ({ a: ++builds })))
  const host = yield* Scope.make()
  const build = (memo: Layer.MemoMap) => Effect.flatMap(Scope.fork(host, "sequential"), (scope) => Layer.buildWithMemoMap(layer, memo, scope))
  const shared = yield* Layer.makeMemoMap
  yield* build(shared)
  yield* build(shared)
  expect(builds).toBe(1)
  yield* build(yield* Layer.makeMemoMap)
  expect(builds).toBe(2)
  yield* Scope.addFinalizer(yield* Scope.fork(host, "sequential"), Effect.sync(() => { closed = true }))
  yield* Scope.close(host, Exit.void)
  expect(closed).toBe(true)
}))

it.live("E5: SubscriptionRef.changes emits the current value, then every change", () => Effect.gen(function* () {
  const ref = yield* SubscriptionRef.make(1)
  const first = yield* Deferred.make<void>()
  const fiber = yield* Effect.forkChild(SubscriptionRef.changes(ref).pipe(Stream.tap(() => Deferred.succeed(first, undefined)), Stream.take(3), Stream.runCollect))
  yield* Deferred.await(first)
  yield* SubscriptionRef.set(ref, 2)
  yield* SubscriptionRef.set(ref, 3)
  expect(Array.from(yield* Fiber.join(fiber))).toEqual([1, 2, 3])
}))

it.effect("E6: a Context.Reference has a default and is inherited by forked fibers", () => Effect.gen(function* () {
  const Held = Context.Reference<ReadonlySet<string>>("smoke/Held", { defaultValue: () => new Set() })
  expect((yield* Held).size).toBe(0)
  const inherited = yield* Effect.gen(function* () {
    const scope = yield* Effect.scope
    const child = yield* Fiber.join(yield* Effect.forkChild(Effect.gen(function* () { return yield* Held })))
    const inScope = yield* Fiber.join(yield* Effect.forkIn(Effect.gen(function* () { return yield* Held }), scope))
    return [child.has("x"), inScope.has("x")]
  }).pipe(Effect.scoped, Effect.provideService(Held, new Set(["x"])))
  expect(inherited).toEqual([true, true])
}))

it.live("E7: interrupting and awaiting a child runs its finalizers before the caller's release", () => Effect.gen(function* () {
  const log: Array<string> = [], began = yield* Deferred.make<void>()
  const run = Effect.acquireRelease(Effect.void, () => Effect.sync(() => { log.push("child-finalizer") })).pipe(Effect.andThen(Deferred.succeed(began, undefined)), Effect.andThen(Effect.never), Effect.scoped)
  const caller = yield* Effect.forkChild(Effect.acquireUseRelease(
    Effect.void,
    () => Effect.flatMap(Effect.forkChild(run), (child) => Fiber.join(child).pipe(Effect.onInterrupt(() => Fiber.interrupt(child)))),
    () => Effect.sync(() => { log.push("lease-released") })))
  yield* Deferred.await(began)
  yield* Fiber.interrupt(caller)
  expect(log).toEqual(["child-finalizer", "lease-released"])
  expect(yield* Effect.never.pipe(Effect.timeoutOrElse({ duration: "5 millis", orElse: () => Effect.succeed("late") }))).toBe("late")
}))

class DrainTimeout extends Schema.TaggedError<DrainTimeout>()("DrainTimeout", { id: Schema.String, leases: Schema.Number }) {}
class HostClosed extends Schema.TaggedError<HostClosed>()("HostClosed", {}) {}
it.effect("E8: Schema.TaggedError is narrowed by catchTag", () => Effect.gen(function* () {
  const failing: Effect.Effect<string, DrainTimeout | HostClosed> = Effect.fail(new DrainTimeout({ id: "a", leases: 2 }))
  const narrowed: Effect.Effect<string, HostClosed> = Effect.catchTag(failing, "DrainTimeout", (e) => Effect.succeed(`${e.id}:${e.leases}`))
  expect(yield* narrowed).toBe("a:2")
}))

it.effect("E9: two key objects with one identifier read the same entry, so KeyMismatch needs its own check", () => Effect.gen(function* () {
  class Copy extends Context.Service<Copy, { readonly a: number }>()("smoke/Alpha") {}
  expect(Alpha.key).toBe("smoke/Alpha")
  expect(Option.getOrThrow(yield* Effect.serviceOption(Copy).pipe(Effect.provideService(Alpha, { a: 1 }))).a).toBe(1)
  expect(Option.isNone(yield* Effect.serviceOption(Beta))).toBe(true)
}))
