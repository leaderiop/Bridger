// Values that plugins add to one place, each for as long as its scope lasts (references/core behaviour 19).
import { expect } from "@effect/vitest"
import { Annotation, Bridger, ContributionRegistry, Plugin, type HostSnapshot } from "../src/index.js"
import { Arbitrary, Clock, Context, Deferred, Effect, Exit, Fiber, Layer, Option, Schema, Scope, Stream } from "effect"
import { TestClock } from "effect/testing"
import { SteppedHost } from "../src/testing/TestHost.js"
import { closable, errorOf, failureOf, fork, id, installed, logged, matching, pass, settle, states, based } from "./support.js"
import { it } from "./watched.js"

type Registry = ContributionRegistry.Registry<string>
/** Adds in a scope of its own, and yields what closes that. */
const added = (registry: Registry, name: string, priority?: number) => Effect.gen(function* () {
  const scope = yield* Scope.make()
  yield* Scope.provide(registry.add(name, `value of ${name}`, priority === undefined ? {} : { priority }), scope)
  return Scope.close(scope, Exit.void)
})
const ids = (registry: Registry) => Effect.map(registry.view, ({ entries }) => entries.map((x) => x.id))
/** Collects a stream from here on. */
const collect = <X>(stream: Stream.Stream<X>) => Effect.gen(function* () {
  const seen: Array<X> = [], fiber = yield* fork(Stream.runForEach(stream, (x) => Effect.sync(() => { seen.push(x) })))
  return { seen, fiber }
})
/** Uses `name` until `open` is done, and logs how that ended. */
const using = (registry: Registry, name: string, open: Deferred.Deferred<void>, log: Array<string> = []) =>
  fork(registry.use(name, (value) => Effect.as(Deferred.await(open), value).pipe(Effect.onExit((exit) => Effect.sync(() => { log.push(Exit.isSuccess(exit) ? "done" : "interrupted") })))))

// ---- a plugin that contributes
class Menu extends Context.Service<Menu, Registry>()("test/Menu") {}
const contributor = (name: string, items: ReadonlyArray<string>, log: Array<string> = []) => Plugin.fromLayer({
  id: name, requires: [Menu], provides: []
}, () => Layer.effectDiscard(Effect.gen(function* () {
    const menu = yield* Menu
    for (const item of items) {
      yield* Effect.acquireRelease(Effect.void, () => Effect.sync(() => { log.push(`${item} released`) }))
      yield* menu.add(item, `${item} of ${name}`)
    }
  })))

it.effect("BEH-BR-163, 164: what is added stays until its scope closes, the last first, and leaves the rest as it is", () => Effect.gen(function* () {
  const registry = yield* ContributionRegistry.make<string>({ name: "registry" }), scope = yield* Scope.make(), views = yield* collect(registry.changes)
  yield* added(registry, "other")
  yield* Scope.provide(Effect.andThen(registry.add("a", "1"), registry.add("b", "2")), scope)
  expect(yield* registry.get("a")).toEqual(Option.some("1"))
  yield* settle
  views.seen.length = 0
  yield* Scope.close(scope, Exit.void)
  yield* settle
  expect([yield* ids(registry), yield* registry.get("a"), yield* registry.get("nobody")]).toEqual([["other"], Option.none(), Option.none()])
  expect(views.seen.at(-1)).toMatchObject({ revision: 5, entries: [{ id: "other" }] })
}))

it.effect("BEH-BR-163: an id is taken once, by one of two that want it at the same time", () => Effect.gen(function* () {
  const registry = yield* ContributionRegistry.make<string>({ name: "registry" })
  const both = yield* Effect.forEach(["1", "2"], (value) => Effect.exit(registry.add("a", value)), { concurrency: 2 })
  expect(both.filter(Exit.isSuccess).length).toBe(1)
  expect(failureOf(both.find(Exit.isFailure) ?? Exit.void)).toMatchObject({ _tag: "DuplicateContribution", id: "a" })
  expect((yield* registry.view).revision).toBe(1)
}))

it.effect("BEH-BR-163: a priority that is no finite number is a defect, and adds nothing", () => Effect.gen(function* () {
  const registry = yield* ContributionRegistry.make<string>({ name: "menu" })
  for (const priority of [NaN, Infinity]) expect(failureOf(yield* Effect.exit(registry.add("a", "1", { priority })))).toMatchObject({ message: matching(/registry menu: the priority of a/) })
  expect(yield* registry.view).toEqual({ revision: 0, entries: [] })
}))

it.effect("BEH-BR-167: limits are positive and finite, or \"forever\"", () => Effect.gen(function* () {
  for (const options of [{ drainTimeout: 0 }, { revokeTimeout: Infinity }]) expect(failureOf(yield* Effect.exit(ContributionRegistry.make({ name: "registry", ...options })))).toMatchObject({ message: matching(/must be a positive finite duration/) })
}))

it.effect("BEH-BR-165: a view is in order of priority and then of id, and each change is one revision", () => Effect.gen(function* () {
  const registry = yield* ContributionRegistry.make<string>({ name: "registry" })
  yield* added(registry, "b")
  yield* added(registry, "Z")
  yield* added(registry, "last", 5)
  const close = yield* added(registry, "first", -1)
  yield* added(registry, "a")
  expect(yield* registry.view).toMatchObject({ revision: 5, entries: [{ id: "first", priority: -1, value: "value of first" }, { id: "Z" }, { id: "a" }, { id: "b" }, { id: "last" }] })
  expect((yield* registry.view).entries[0]).not.toHaveProperty("owner")
  yield* errorOf(Effect.scoped(registry.add("a", "again")))
  yield* close
  expect([(yield* registry.view).revision, yield* ids(registry)]).toEqual([6, ["Z", "a", "b", "last"]])
}))

it.effect("BEH-BR-165: a subscriber gets the view there is, then newer ones; a slow one gets the latest; all end with the registry", () => Effect.gen(function* () {
  const scope = yield* Scope.make(), registry = yield* Scope.provide(ContributionRegistry.make<string>({ name: "registry" }), scope), open = yield* Deferred.make<void>()
  yield* added(registry, "a")
  const quick: Array<number> = [], slow: Array<number> = []
  const reading = yield* fork(Stream.runForEach(registry.changes, ({ revision }) => Effect.sync(() => { quick.push(revision) })))
  const late = yield* fork(Stream.runForEach(registry.changes, ({ revision }) => Effect.andThen(Effect.sync(() => { slow.push(revision) }), Deferred.await(open))))
  for (const name of ["b", "c", "d"]) { yield* added(registry, name); yield* settle }
  expect(quick).toEqual([1, 2, 3, 4])
  yield* Scope.close(scope, Exit.void)
  yield* Deferred.succeed(open, undefined)
  yield* Fiber.join(reading)
  yield* Fiber.join(late)
  expect(slow).toEqual([1, 4])
  // Whoever comes later still learns where it ended.
  expect((yield* Stream.runCollect(registry.changes)).map(({ revision }) => revision)).toEqual([4])
}))

it.effect("BEH-BR-164, 166, 167: out of sight at once, but there for who uses it, and the id is taken until then", () => Effect.gen(function* () {
  const registry = yield* ContributionRegistry.make<string>({ name: "registry" }), open = yield* Deferred.make<void>(), notices = yield* collect(registry.revocations)
  const close = yield* added(registry, "a"), user = yield* using(registry, "a", open)
  yield* added(registry, "b")
  const everybody = yield* fork(registry.useAll((view) => Effect.as(Deferred.await(open), view.entries.map((x) => x.id))))
  const closing = yield* fork(close)
  expect([yield* ids(registry), yield* registry.get("a"), closing.pollUnsafe()]).toEqual([["b"], Option.none(), undefined])
  expect(yield* errorOf(registry.use("a", Effect.succeed))).toMatchObject({ _tag: "ContributionUnavailable", id: "a" })
  expect(yield* registry.useAll((view) => Effect.succeed(view.entries.map((x) => x.id)))).toEqual(["b"])
  expect(yield* errorOf(Effect.scoped(registry.add("a", "new")))).toMatchObject({ _tag: "DuplicateContribution" })
  yield* Deferred.succeed(open, undefined)
  yield* Fiber.join(closing)
  expect([yield* Fiber.join(user), yield* Fiber.join(everybody)]).toEqual([Exit.succeed("value of a"), Exit.succeed(["a", "b"])])
  yield* registry.add("a", "new")
  yield* settle
  expect([yield* registry.get("a"), notices.seen]).toEqual([Option.some("new"), []])
}))

it.effect("BEH-BR-167: at the limit the callbacks are interrupted, and their finalizers still find it", () => Effect.gen(function* () {
  const { layer, lines } = logged()
  yield* Effect.gen(function* () {
    const registry = yield* ContributionRegistry.make<string>({ name: "menu", drainTimeout: "5 seconds" }), open = yield* Deferred.make<void>(), log: Array<string> = []
    const notices = yield* collect(registry.revocations), scope = yield* Scope.make()
    yield* Scope.provide(Effect.andThen(Effect.addFinalizer(() => Effect.sync(() => { log.push("resource released") })), registry.add("a", "1")), scope)
    const one = yield* using(registry, "a", open, log), all = yield* fork(registry.useAll(() => Deferred.await(open)))
    const closing = yield* fork(Scope.close(scope, Exit.void))
    yield* pass("4 seconds")
    expect(closing.pollUnsafe()).toBeUndefined()
    yield* pass("1 second")
    yield* Fiber.join(closing)
    expect(log).toEqual(["interrupted", "resource released"])
    expect([failureOf(yield* Fiber.join(one)), failureOf(yield* Fiber.join(all))]).toMatchObject([{ _tag: "LeaseRevoked", of: { kind: "contribution", id: "a" } }, { _tag: "LeaseRevoked", of: { kind: "contribution", id: "a" } }])
    expect(notices.seen).toEqual([{ registry: "menu", id: "a", holders: 2, stuck: 0, at: "1970-01-01T00:00:05.000Z", seq: 1 }])
  }).pipe(Effect.provide(layer))
  expect(lines).toEqual(["Warn Bridger: registry menu: removing a interrupted 2 that used it"])
}))

it.effect("BEH-BR-167: finalizers that do not end hold the removal for `revokeTimeout` only, and are told of", () => Effect.gen(function* () {
  const registry = yield* ContributionRegistry.make<string>({ name: "registry", drainTimeout: "5 seconds", revokeTimeout: "2 seconds" }), open = yield* Deferred.make<void>()
  const notices = yield* collect(registry.revocations), close = yield* added(registry, "a")
  const user = yield* fork(registry.use("a", () => Effect.onInterrupt(Effect.never, () => Deferred.await(open)))), quick = yield* using(registry, "a", open)
  const closing = yield* fork(close)
  yield* pass("5 seconds")
  expect([closing.pollUnsafe(), failureOf(yield* Fiber.join(quick))]).toMatchObject([undefined, { _tag: "LeaseRevoked" }])
  yield* pass("2 seconds")
  yield* Fiber.join(closing)
  expect(notices.seen).toMatchObject([{ holders: 2, stuck: 1 }])
  // Not interrupted again: it ends when it can.
  expect(user.pollUnsafe()).toBeUndefined()
  yield* registry.add("a", "new")
  yield* Deferred.succeed(open, undefined)
  expect(failureOf(yield* Fiber.join(user))).toMatchObject({ _tag: "LeaseRevoked" })
}))

it.effect("BEH-BR-167: one that uses two is taken back once, and the other waits for it to end", () => Effect.gen(function* () {
  const registry = yield* ContributionRegistry.make<string>({ name: "registry", drainTimeout: "5 seconds", revokeTimeout: "1 minute" }), open = yield* Deferred.make<void>(), notices = yield* collect(registry.revocations)
  const closes = [yield* added(registry, "a"), yield* added(registry, "b")]
  const user = yield* fork(registry.useAll(() => Effect.onInterrupt(Effect.never, () => Deferred.await(open)))), closing = yield* fork(Effect.forEach(closes, (close) => close, { concurrency: 2 }))
  yield* pass("5 seconds")
  expect(yield* errorOf(Effect.scoped(registry.add("b", "new")))).toMatchObject({ _tag: "DuplicateContribution" })
  yield* Deferred.succeed(open, undefined)
  yield* Fiber.join(closing)
  yield* Fiber.join(user)
  expect(notices.seen).toMatchObject([{ holders: 1, stuck: 0, seq: 1 }])
}))

it.effect("BEH-BR-167: \"forever\" waits, however long", () => Effect.gen(function* () {
  const registry = yield* ContributionRegistry.make<string>({ name: "registry", drainTimeout: "forever" }), open = yield* Deferred.make<void>()
  const close = yield* added(registry, "a"), user = yield* using(registry, "a", open), closing = yield* fork(close)
  yield* pass("30 days")
  expect(closing.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(open, undefined)
  yield* Fiber.join(closing)
  expect(yield* Fiber.join(user)).toEqual(Exit.succeed("value of a"))
}))

it.effect("BEH-BR-167: notices are for who listens, numbered without a gap, and end with the registry", () => Effect.gen(function* () {
  const scope = yield* Scope.make(), registry = yield* Scope.provide(ContributionRegistry.make<string>({ name: "registry", drainTimeout: "1 second" }), scope), never = yield* Deferred.make<void>()
  const revoke = Effect.gen(function* () {
    const close = yield* added(registry, "a")
    yield* using(registry, "a", never)
    const closing = yield* fork(close)
    yield* pass("1 second")
    yield* Fiber.join(closing)
  })
  yield* revoke
  const notices = yield* collect(registry.revocations)
  yield* revoke
  yield* revoke
  expect(notices.seen.map(({ seq }) => seq)).toEqual([2, 3])
  yield* Scope.close(scope, Exit.void)
  yield* Fiber.join(notices.fiber)
  expect(yield* Stream.runCollect(registry.revocations)).toEqual([])
}))

it.effect("BEH-BR-166: a caller that is interrupted ends its callback first, and then its hold", () => Effect.gen(function* () {
  const registry = yield* ContributionRegistry.make<string>({ name: "registry" }), open = yield* Deferred.make<void>(), log: Array<string> = []
  const close = yield* added(registry, "a")
  const user = yield* Effect.forkChild(registry.use("a", () => Effect.onInterrupt(Effect.never, () => Effect.andThen(Deferred.await(open), Effect.sync(() => { log.push("ended") })))))
  yield* settle
  yield* fork(Fiber.interrupt(user))
  const closing = yield* fork(Effect.andThen(close, Effect.sync(() => { log.push("removed") })))
  yield* Deferred.succeed(open, undefined)
  yield* Fiber.join(closing)
  expect(log).toEqual(["ended", "removed"])
}))

it.effect("BEH-BR-166: a callback has the caller's references, its own failure, and at most the time that it is given", () => Effect.gen(function* () {
  const registry = yield* ContributionRegistry.make<string>({ name: "registry" }), Tenant = Context.Reference<string>("test/Tenant", { defaultValue: () => "none" })
  yield* registry.add("a", "1")
  expect(yield* registry.use("a", () => Tenant).pipe(Effect.provideService(Tenant, "acme"))).toBe("acme")
  expect(yield* errorOf(registry.use("a", () => Effect.fail("own")))).toBe("own")
  const one = yield* fork(registry.use("a", () => Effect.never, { timeout: "2 seconds" })), all = yield* fork(registry.useAll(() => Effect.never, { timeout: "2 seconds" }))
  yield* pass("2 seconds")
  const [alone, together] = [failureOf(yield* Fiber.join(one)), failureOf(yield* Fiber.join(all))]
  expect([alone, together]).toMatchObject([{ _tag: "LeaseTimeout", of: { kind: "contribution", id: "a" }, timeout: 2000 }, { _tag: "LeaseTimeout", timeout: 2000 }])
  expect(together).not.toHaveProperty("id", "a")
  // The caller's own deadline counts when it is earlier, as for `Host.use`.
  const at = (yield* Clock.currentTimeMillis) + 1000
  const bound = yield* fork(registry.use("a", () => Effect.never, { timeout: "1 hour" }).pipe(Annotation.add(Annotation.Deadline, { at })))
  yield* TestClock.adjust("1 second")
  expect(failureOf(yield* Fiber.join(bound))).toMatchObject({ _tag: "LeaseTimeout", timeout: 1000 })
}))

// ---- with a host
it.effect("BEH-BR-119, 163, 165, 168: what a plugin adds names it, there and in `inspect`, and goes with it in its place among what it acquired", () => Effect.gen(function* () {
  const menu = yield* ContributionRegistry.make<string>({ name: "menu" }), log: Array<string> = []
  yield* menu.add("app", "of the application")
  const { close, host } = yield* installed([contributor("sales", ["orders", "quotes"], log)], { base: based(Menu, menu) })
  expect((yield* menu.view).entries.map((x) => [x.id, x.owner])).toEqual([["app", undefined], ["orders", id("sales")], ["quotes", id("sales")]])
  expect((yield* host.plugin("sales").inspect).contributions).toEqual([{ registry: "menu", id: "orders", policed: false }, { registry: "menu", id: "quotes", policed: false }])
  // A restart may add the same ids again.
  yield* host.plugin("sales").restart()
  yield* host.awaitIdle()
  expect(yield* ids(menu)).toEqual(["app", "orders", "quotes"])
  log.length = 0
  const open = yield* Deferred.make<void>(), user = yield* using(menu, "quotes", open, log), disabling = yield* fork(host.plugin("sales").disable())
  // Both are out of sight as soon as it stops, and are removed the last first.
  expect([yield* ids(menu), (yield* host.plugin("sales").inspect).contributions.length]).toEqual([["app"], 2])
  yield* Deferred.succeed(open, undefined)
  yield* Fiber.join(disabling)
  yield* Fiber.join(user)
  expect(log).toEqual(["done", "quotes released", "orders released"])
  expect([yield* ids(menu), (yield* host.plugin("sales").inspect).contributions]).toEqual([["app"], []])
  yield* close
}))

it.effect("BEH-BR-119, 164: a plugin can take back one thing while it runs, and is no longer listed with it", () => Effect.gen(function* () {
  const menu = yield* ContributionRegistry.make<string>({ name: "registry" }), scope = yield* Scope.make()
  const { host } = yield* installed([Plugin.fromLayer({ id: "sales", requires: [Menu], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
    const items = yield* Menu
    yield* items.add("orders", "1")
    yield* Scope.provide(items.add("offer", "2"), scope)
  })))], { base: based(Menu, menu) })
  yield* Scope.close(scope, Exit.void)
  expect([(yield* host.plugin("sales").inspect).contributions, yield* ids(menu)]).toEqual([[{ registry: "registry", id: "orders", policed: false }], ["orders"]])
}))

it.effect("BEH-BR-163, 164: a build that fails takes back what it added", () => Effect.gen(function* () {
  const menu = yield* ContributionRegistry.make<string>({ name: "registry" }), { host } = yield* closable({ base: based(Menu, menu) })
  yield* menu.add("orders", "taken")
  yield* host.install(contributor("sales", ["quotes", "orders"]), { onFailure: "report" })
  expect(states(yield* host.awaitIdle())).toEqual({ sales: "failed" })
  expect(yield* ids(menu)).toEqual(["orders"])
}))

it.effect("BEH-BR-088, 166: a callback that waits for the plugin of what it uses is refused at once, also from a hold of a scope", () => Effect.gen(function* () {
  const menu = yield* ContributionRegistry.make<string>({ name: "registry", drainTimeout: "5 seconds" }), { host } = yield* installed([contributor("sales", ["orders"])], { base: based(Menu, menu) })
  for (const waiting of [menu.use("orders", () => host.plugin("sales").disable()), menu.useAll(() => host.plugin("sales").disable()), Effect.scoped(Effect.andThen(menu.acquire("orders"), host.plugin("sales").disable()))])
    expect(yield* errorOf(waiting)).toMatchObject({ _tag: "WouldDeadlock", ...id("sales") })
  expect(states(yield* host.snapshot)).toEqual({ sales: "active" })
  yield* host.plugin("sales").disable()
}))

const Name = Schema.Literals(["a", "b", "c"])
it.effect.prop("BEH-BR-164, 160: whatever plugins came and went, in whatever order, the registry has what those there contribute", [Arbitrary.array(Arbitrary.schema(Schema.Struct({ op: Schema.Literals(["install", "remove", "disable", "enable", "restart"]), at: Name, step: Name })), { maxLength: 14 })], ([script]) => Effect.gen(function* () {
  const scope = yield* Scope.make(), menu = yield* Scope.provide(ContributionRegistry.make<string>({ name: "registry" }), scope), host = yield* Scope.provide(SteppedHost.make({ base: based(Menu, menu) }), scope)
  const plugins = { a: contributor("a", ["a1", "a2"]), b: contributor("b", ["b1"]), c: contributor("c", ["c1"]) }
  for (const { at, op, step } of script) {
    yield* fork<unknown, unknown, never>(op === "install" ? host.install(plugins[at]) : host.plugin(at)[op]())
    yield* host.stepPlugin(step)
  }
  const { plugins: there }: HostSnapshot = yield* host.runUntilIdle, active = there.flatMap(({ id, state }) => state === "active" ? [id] : [])
  expect(yield* ids(menu)).toEqual(active.flatMap((name) => name === "a" ? ["a1", "a2"] : [`${name}1`]).sort())
  yield* Scope.close(scope, Exit.void)
}), { arbitrary: { runs: 40, size: 14 } })

it("BEH-BR-162: it is a value like any other, and needs no host", () => {
  expect(Object.keys(ContributionRegistry).sort()).toEqual(["arrangement", "listing", "make", "open", "point", "pointOf"])
  expect(Bridger).not.toHaveProperty("ContributionRegistry")
})
