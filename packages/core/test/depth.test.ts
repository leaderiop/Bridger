// How deep a fiber is in dispatches, rounds of proposals and calls of members, where these lead to each other, and who waits for it (BEH-BR-140, 144, 168, 236 and 251).
import { expect } from "@effect/vitest"
import { Context, Deferred, Effect, Exit, Layer, Schema, Scope, Stream } from "effect"
import { AuditSink, Bridger, Contract, ContributionRegistry, Event, Extensible, Plugin, Proposals } from "../src/index.js"
import { A, closable, failureOf, pass, recorder, service, settle } from "./support.js"
import { closeAfter, it } from "./watched.js"

interface Reviewing { readonly review: (n: number) => Effect.Effect<string> }
class Review extends Context.Service<Review, Reviewing>()("test/Review@1") {}
const contract = Contract.proposal(Review, { version: "1.0.0", methods: { review: Contract.method({ payload: Schema.Number, success: Schema.String }) } })
interface Pricing { readonly of: (n: number) => Effect.Effect<number>; readonly each: (n: number) => Stream.Stream<number> }
class Prices extends Context.Service<Prices, Pricing>()("test/Prices") {}
const Told = Event.emit<number>("test/told"), Asked = Event.parallel<number, unknown>("test/asked"), Other = Event.parallel<number, unknown>("test/other"), Wrapped = Event.waterfall<string>("test/wrapped")

/** More rounds than any guard lets by that counts dispatches: a loop that gets there would never have ended. */
const ENDLESS = 60
const counted = () => {
  let rounds = 0
  return { rounds: () => rounds, round: <X, E>(work: () => Effect.Effect<X, E>) => Effect.suspend((): Effect.Effect<X | undefined, E> => ++rounds > ENDLESS ? Effect.undefined : work()) }
}
/** What `list` has before the clock moves. Then it does, so that what waits for itself is given up. */
const withoutWaiting = <X>(list: ReadonlyArray<X>) => Effect.gen(function* () {
  yield* settle
  const now = [...list]
  yield* pass("1 minute")
  return now
})
const bus = (limits: NonNullable<Bridger.BridgerOptions["limits"]> = {}) => Effect.gen(function* () {
  const { close, host } = yield* closable({ limits })
  return { close, host, events: yield* host.use(Bridger.Events, Effect.succeed) }
})
const reviews = (name = "reviews") => ContributionRegistry.make({ name, contract })
const asking = (registry: Effect.Success<ReturnType<typeof reviews>>) => Proposals.collect(registry, "review", 1, { timeout: "5 seconds", onFailure: "report" }).pipe(Effect.orDie)

it.effect("BEH-BR-144: a round of proposals inside a dispatch counts on, so a loop through both ends at the cap", () => Effect.gen(function* () {
  const { events } = yield* bus({ emitDepthCap: 3 }), { round, rounds } = counted(), ends: Array<unknown> = []
  // A registry for each round: the guard of a round sees no loop in this.
  yield* events.on(Asked, (n) => Effect.gen(function* () {
    const registry = yield* reviews(`reviews ${n}`)
    yield* registry.add("asks", { review: () => round(() => Effect.onExit(events.parallel(Asked, n + 1), (exit) => Effect.sync(() => { ends.push(String(failureOf(exit))) }))).pipe(Effect.as("")) }, { implements: contract })
    yield* asking(registry)
  }).pipe(Effect.scoped, Effect.orDie))
  yield* events.parallel(Asked, 1)
  expect([rounds(), ends[0]]).toEqual([3, "Error: events nest deeper than emitDepthCap, 3: test/asked -> test/asked -> test/asked -> test/asked"])
}))

it.effect("BEH-BR-236: a registry is not asked again by a listener that one of its participants waits for", () => Effect.gen(function* () {
  const { events } = yield* bus(), registry = yield* reviews(), { round, rounds } = counted(), ends: Array<unknown> = []
  yield* events.on(Asked, () => Effect.onExit(asking(registry), (exit) => Effect.sync(() => { ends.push(String(failureOf(exit))) })))
  yield* registry.add("asks", { review: () => round(() => events.parallel(Asked, 1)).pipe(Effect.as("")) }, { implements: contract })
  expect(yield* asking(registry)).toMatchObject({ failures: [{ id: "asks", reason: "defect" }] })
  expect([rounds(), ends]).toEqual([1, ["Error: proposals: registry reviews is asked by one that it is asking"]])
}))

it.effect("BEH-BR-236: a listener that no participant waits for may ask the registry again, and a loop of that ends at the cap", () => Effect.gen(function* () {
  const { events, host } = yield* bus({ emitDepthCap: 3 }), registry = yield* reviews(), { round, rounds } = counted(), seen = yield* recorder(host), ends: Array<unknown> = []
  yield* events.on(Told, () => Effect.flatMap(asking(registry), ({ failures, proposals }) => Effect.sync(() => { ends.push([failures, proposals.length]) })))
  yield* registry.add("tells", { review: () => round(() => events.emit(Told, 1)).pipe(Effect.as("")) }, { implements: contract })
  yield* asking(registry)
  yield* settle
  expect(rounds()).toBe(4)
  expect(ends.filter((end) => JSON.stringify(end) === "[[],1]")).toHaveLength(2)
  expect(seen).toEqual([])
}))

it.effect("BEH-BR-144, 168: a loop through a member, a dispatch and a round of proposals ends, also in a stream", () => Effect.gen(function* () {
  for (const member of ["of", "each"] as const) {
    const { events } = yield* bus(), { round, rounds } = counted(), calls = (n: number): Effect.Effect<unknown> => member === "of" ? extended.service.of(n) : Stream.runDrain(extended.service.each(n))
    const extended = yield* Extensible.make(Prices, () => ({ of: Effect.succeed, each: (n) => Stream.make(n) }))
    const through = (n: number) => Effect.gen(function* () {
      const registry = yield* reviews(`reviews ${n}`)
      yield* registry.add("asks", { review: () => round(() => events.parallel(Asked, n + 1)).pipe(Effect.as("")) }, { implements: contract })
      yield* asking(registry)
    }).pipe(Effect.scoped, Effect.orDie)
    yield* extended.registry.add("asks", { of: (next, n) => Effect.andThen(through(n), next(n)), each: (next, n) => Stream.unwrap(Effect.as(through(n), next(n))) })
    yield* events.on(Asked, calls)
    yield* calls(1)
    expect([member, rounds()]).toEqual([member, 17])
  }
}))

it.effect("BEH-BR-144: the code that gives a configuration is inside the dispatch that asks for it", () => Effect.gen(function* () {
  let source: Effect.Effect<unknown, unknown> = Effect.void
  const { host } = yield* closable({ limits: { emitDepthCap: 1 }, config: () => Effect.as(Effect.suspend(() => source), "x") })
  const events = yield* host.use(Bridger.Events, Effect.succeed), ends: Array<unknown> = []
  yield* host.install(Plugin.fromLayer({ id: "p", requires: [], provides: [], config: Schema.String }, () => Layer.empty))
  yield* host.awaitIdle()
  source = Effect.onExit(events.parallel(Other, 1), (exit) => Effect.sync(() => { ends.push(Exit.isSuccess(exit) ? "done" : String(failureOf(exit))) }))
  yield* events.on(Asked, () => Effect.orDie(host.plugin("p").reconfigure({ configFrom: "source" })))
  yield* Effect.exit(events.parallel(Asked, 1))
  yield* settle
  expect(ends).toEqual(["Error: events nest deeper than emitDepthCap, 1: test/asked -> test/other"])
}))

it.effect("BEH-BR-144, 251: the event that woke a plugin is as deep as the dispatch that woke it", () => Effect.gen(function* () {
  const { events, host } = yield* bus({ emitDepthCap: 2 }), seen = yield* recorder(host)
  yield* host.install(Plugin.lazy({
    manifest: { manifestVersion: 1, id: "sleeper", version: "1.0.0", provides: [], requires: [{ serviceId: Bridger.Events.key }], activation: [{ _tag: "OnEvent", eventId: Told.id }] },
    load: Effect.succeed({ ...Plugin.fromLayer({ id: "sleeper", requires: [Bridger.Events], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(Bridger.Events, (events) => events.on(Told, () => events.parallel(Other, 1))))), meta: { version: "1.0.0" } })
  }))
  yield* events.on(Asked, () => events.emit(Told, 1))
  yield* events.parallel(Asked, 1)
  yield* settle
  expect(seen.filter(({ type }) => type === "listener-failed")).toMatchObject([{ plugin: { id: "sleeper" }, message: "events nest deeper than emitDepthCap, 2: test/asked -> test/told -> test/other" }])
}))

it.effect("BEH-BR-140: a listener that a participant closes the scope of, for whom it waits, is not waited for", () => Effect.gen(function* () {
  const { events } = yield* bus(), registry = yield* reviews(), scope = yield* Scope.make()
  yield* registry.add("closes", { review: () => Effect.as(Scope.close(scope, Exit.void), "closed") }, { implements: contract })
  const ended: Array<unknown> = []
  yield* Scope.provide(events.on(Asked, () => Effect.map(asking(registry), (answer) => { ended.push(answer) })), scope)
  yield* Effect.forkChild(events.parallel(Asked, 1))
  expect(yield* withoutWaiting(ended)).toMatchObject([{ failures: [], proposals: [{ value: "closed" }] }])
}))

it.effect("BEH-BR-140, 143: a listener whose scope is closed by what it runs with `next` is not waited for", () => Effect.gen(function* () {
  const { events } = yield* bus(), scope = yield* Scope.make(), done: Array<string> = []
  yield* Scope.provide(events.around(Wrapped, (_, next) => next), scope)
  yield* Effect.forkChild(Effect.as(Scope.close(scope, Exit.void), "closed").pipe(events.waterfall(Wrapped, "x"), Effect.tap((end) => Effect.sync(() => { done.push(String(end)) }))))
  expect(yield* withoutWaiting(done)).toEqual(["closed"])
}))

it.effect("BEH-BR-140: a listener that was registered in another one may end itself", () => Effect.gen(function* () {
  const { events } = yield* bus(), scope = yield* Scope.make(), done: Array<string> = []
  yield* Effect.scoped(Effect.gen(function* () {
    yield* events.on(Asked, () => Scope.provide(events.on(Other, () => Effect.andThen(Scope.close(scope, Exit.void), Effect.sync(() => { done.push("closed") }))), scope))
    yield* events.parallel(Asked, 1)
  }))
  yield* Effect.forkChild(events.parallel(Other, 1))
  expect(yield* withoutWaiting(done)).toEqual(["closed"])
}))

it.effect("BEH-BR-140: a listener is waited for when one that it has told, and does not wait for, closes its scope", () => Effect.gen(function* () {
  const { events } = yield* bus(), scope = yield* Scope.make(), log: Array<string> = [], go = yield* Deferred.make<void>()
  yield* events.on(Told, () => Effect.andThen(Scope.close(scope, Exit.void), Effect.sync(() => { log.push("scope closed") })))
  yield* Scope.provide(events.on(Asked, () => Effect.andThen(events.emit(Told, 1), Effect.andThen(Deferred.await(go), Effect.sync(() => { log.push("listener ended") })))), scope)
  yield* Effect.forkChild(events.parallel(Asked, 1))
  yield* settle
  expect(log).toEqual([])
  yield* Deferred.succeed(go, undefined)
  yield* settle
  expect(log).toEqual(["listener ended", "scope closed"])
}))

it.effect("BEH-BR-192: what a host tells an audit sink is no part of whoever made the host", () => Effect.gen(function* () {
  const registry = yield* reviews(), { events } = yield* bus({ emitDepthCap: 1 }), ends: Array<string> = []
  const note = (what: string, work: Effect.Effect<unknown, unknown>) => Effect.map(Effect.exit(work), (exit) => { ends.push(`${what}: ${Exit.isSuccess(exit) ? "done" : String(failureOf(exit))}`) })
  // A participant does not see who watches over this test.
  const scope = yield* Scope.make(), made = Bridger.make().pipe(Scope.provide(scope), Effect.provideService(AuditSink, { record: () => Effect.andThen(note("asks", asking(registry)), note("dispatches", events.parallel(Other, 1))) }))
  const hosts: Array<Bridger.Host> = []
  yield* closeAfter(Scope.close(scope, Exit.void))
  yield* registry.add("makes", { review: () => hosts.length > 0 ? Effect.succeed("") : Effect.map(made, (host) => { hosts.push(host); return "" }) }, { implements: contract })
  yield* events.on(Asked, () => asking(registry))
  yield* events.parallel(Asked, 1)
  yield* settle
  ends.length = 0
  for (const host of hosts) yield* host.install(service("a", A, []))
  yield* settle
  expect([...new Set(ends)].sort()).toEqual(["asks: done", "dispatches: done"])
}))
