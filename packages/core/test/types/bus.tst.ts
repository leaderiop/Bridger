// What the compiler must allow and refuse of the event bus.
import { Context, Effect, Exit, Option, Scope } from "effect"
import { expect, test } from "tstyche"
import { Event, type Answered, type EventBus, type EventKey, type ListenerOptions } from "../../src/index.js"

const Told = Event.emit<{ readonly id: string; readonly n: number }>("a/told")
const Asked = Event.parallel<string, number, "no">("a/asked", { concurrency: 2, failure: "settle" })
const Found = Event.serial<void, string | null, "no">("a/found")
const Wrapped = Event.waterfall<{ readonly id: string }, number, "no">("a/wrapped")
const Bare = Event.waterfall("a/bare")
declare const events: EventBus
declare const ofEmit: ListenerOptions
class Db extends Context.Service<Db, string>()("a/Db") {}

test("an event has one mode, and only parallel has options", () => {
  expect(Event.emit("a/b")).type.toBe<EventKey<[], unknown, unknown, "emit">>()
  expect(Event.serial<string>("a/b")).type.toBe<EventKey<[payload: string], Answered<never>, never, "serial">>()
  expect(Event.serial("a/b")).type.toBe<EventKey<[], Answered<never>, never, "serial">>()
  expect(Event.emit).type.not.toBeCallableWith("a/b", { concurrency: 2 })
  expect(Event.waterfall).type.not.toBeCallableWith("a/b", { failure: "settle" })
  expect(Event.parallel).type.not.toBeCallableWith("a/b", { failure: "ignore" })
})
test("an event can read from its payload which realm it concerns", () => {
  expect(Event.parallel<{ readonly tenant: string }, void, "no">("a/b", { realm: ({ tenant }) => tenant, failure: "settle" })).type.toBe<EventKey<[payload: { readonly tenant: string }], void, "no", "parallel">>()
  expect(Event.emit<{ readonly tenant: string }>("a/b", { realm: ({ tenant }) => tenant })).type.toBe<EventKey<[payload: { readonly tenant: string }], unknown, unknown, "emit">>()
  expect(Event.serial).type.toBeCallableWith("a/b", { realm: (tenant: string) => tenant })
  expect(Event.serial).type.not.toBeCallableWith("a/b", { realm: (tenant: string) => tenant.length })
  expect(Event.waterfall).type.toBeCallableWith("a/b", { realm: (tenant: string) => tenant })
})
test("each event is dispatched its own way", () => {
  expect(events.emit(Told, { id: "x", n: 1 })).type.toBe<Effect.Effect<void>>()
  expect(events.parallel(Asked, "x")).type.toBe<Effect.Effect<ReadonlyArray<number>, "no">>()
  expect(events.serial(Found)).type.toBe<Effect.Effect<Option.Option<string | null>, "no">>()
  expect(Effect.succeed(1).pipe(events.waterfall(Wrapped, { id: "x" }))).type.toBe<Effect.Effect<number, "no">>()
  expect(Effect.void.pipe(events.waterfall(Bare))).type.toBe<Effect.Effect<void>>()
  expect(events.emit).type.not.toBeCallableWith(Asked, "x")
  expect(events.parallel).type.not.toBeCallableWith(Found)
  expect(events.serial).type.not.toBeCallableWith(Asked, "x")
  expect(events.waterfall).type.not.toBeCallableWith(Asked, "x")
  expect(events.emit).type.not.toBeCallableWith(Told)
  expect(events.emit).type.not.toBeCallableWith(Told, { id: "x" })
  expect(events.emit).type.not.toBeCallableWith(Told, { id: 1, n: "x" })
  expect(events.emit).type.not.toBeCallableWith(Told, { id: "x", n: 1, m: 1 })
  expect(events.serial).type.not.toBeCallableWith(Found, "x")
  expect(events.waterfall(Wrapped, { id: "x" })).type.not.toBeCallableWith(Effect.fail("other"))
})
test("a listener fits its event, and needs nothing", () => {
  expect(events.on(Told, () => Effect.void)).type.toBe<Effect.Effect<void, never, Scope.Scope>>()
  expect(events.on(Told, ({ id, n }) => { expect(id).type.toBe<string>(); expect(n).type.toBe<number>(); return Effect.void })).type.toBe<Effect.Effect<void, never, Scope.Scope>>()
  // Whoever emits hears of no failure, so its listeners may fail as they like.
  expect(events.on).type.toBeCallableWith(Told, () => Effect.fail("mail down"))
  expect(events.on).type.toBeCallableWith(Asked, () => Effect.fail("no" as const))
  expect(events.on).type.not.toBeCallableWith(Asked, () => Effect.fail("other" as const))
  expect(events.on).type.not.toBeCallableWith(Asked, () => Effect.succeed("one"))
  expect(events.on).type.not.toBeCallableWith(Asked, (n: number) => Effect.succeed(n))
  expect(events.on).type.not.toBeCallableWith(Told, () => Effect.asVoid(Db))
  expect(events.on).type.not.toBeCallableWith(Wrapped, () => Effect.succeed(1))
})
test("a listener of serial answers with an Option, or says nothing", () => {
  const seen: Array<string> = [], Rule = Event.serial<string, never, "no">("a/rule")
  expect(events.on).type.toBeCallableWith(Found, () => Effect.succeedSome("x"))
  expect(events.on).type.toBeCallableWith(Found, () => Effect.succeedNone)
  expect(events.on).type.toBeCallableWith(Found, () => Effect.gen(function* () { if ((yield* Effect.succeed(1)) > 1) return Option.some(null) }))
  expect(events.on).type.not.toBeCallableWith(Found, () => Effect.succeed("x"))
  expect(events.on).type.not.toBeCallableWith(Found, () => Effect.succeedSome(1))
  // One that watches, as it is usually written. What it returns by accident is refused.
  expect(events.on).type.toBeCallableWith(Rule, () => Effect.log("asked"))
  expect(events.on(Rule, (x) => Effect.sync(() => { seen.push(x) }))).type.toBe<Effect.Effect<void, never, Scope.Scope>>()
  expect(events.on).type.not.toBeCallableWith(Rule, (x: string) => Effect.sync(() => seen.push(x)))
  expect(events.on).type.toBeCallableWith(Rule, (x: string) => x === "" ? Effect.fail("no" as const) : Effect.void)
  expect(events.on).type.not.toBeCallableWith(Rule, () => Effect.succeedSome("x"))
  expect(events.serial(Rule, "x")).type.toBe<Effect.Effect<Option.Option<never>, "no">>()
})
test("only a listener of emit has a bound and an order of its own", () => {
  expect(events.on).type.toBeCallableWith(Told, () => Effect.void, { maxInFlight: 1, serialised: true, priority: 1 })
  expect(events.on).type.toBeCallableWith(Asked, () => Effect.succeed(1), { priority: 1, prepend: true })
  expect(events.on).type.not.toBeCallableWith(Asked, () => Effect.succeed(1), { maxInFlight: 1 })
  expect(events.on).type.not.toBeCallableWith(Found, () => Effect.succeedSome(null), { serialised: true })
  expect(events.on).type.not.toBeCallableWith(Asked, () => Effect.succeed(1), ofEmit)
})
test("code that is generic in the payload can declare and dispatch", () => {
  const tell = <P>(id: string, payload: P) => events.emit(Event.emit<P>(id), payload)
  const ask = <P extends { readonly id: string }>(id: string) => events.on(Event.serial<P>(id), (payload) => Effect.sync(() => { expect(payload.id).type.toBe<string>() }))
  expect(tell("a/b", 1)).type.toBe<Effect.Effect<void>>()
  expect(ask("a/b")).type.toBe<Effect.Effect<void, never, Scope.Scope>>()
  expect(Event.emit<string | undefined>("a/b")).type.toBe<EventKey<[payload: string | undefined], unknown, unknown, "emit">>()
})
test("around and observe are for waterfall", () => {
  expect(events.around(Wrapped, ({ id }, next) => { expect(id).type.toBe<string>(); expect(next).type.toBe<Effect.Effect<number, "no">>(); return next })).type.toBe<Effect.Effect<void, never, Scope.Scope>>()
  expect(events.around(Bare, (next) => { expect(next).type.toBe<Effect.Effect<void>>(); return next }, { priority: 1 })).type.toBe<Effect.Effect<void, never, Scope.Scope>>()
  expect(events.around).type.not.toBeCallableWith(Wrapped, () => Effect.succeed("one"))
  expect(events.around).type.not.toBeCallableWith(Wrapped, () => Effect.succeed(1), { maxInFlight: 1 })
  expect(events.around).type.not.toBeCallableWith(Asked, () => Effect.succeed(1))
  expect(events.observe(Wrapped, ({ id }, exit) => { expect(id).type.toBe<string>(); expect(exit).type.toBe<Exit.Exit<number, "no">>(); return Effect.void })).type.toBe<Effect.Effect<void, never, Scope.Scope>>()
  expect(events.observe(Bare, (exit) => { expect(exit).type.toBe<Exit.Exit<void>>(); return Effect.fail("mail down") }, { serialised: true })).type.toBe<Effect.Effect<void, never, Scope.Scope>>()
  // Either may leave out what comes after the payload.
  expect(events.around(Wrapped, ({ id }) => { expect(id).type.toBe<string>(); return Effect.fail("no" as const) })).type.toBe<Effect.Effect<void, never, Scope.Scope>>()
  expect(events.observe(Wrapped, ({ id }) => { expect(id).type.toBe<string>(); return Effect.void })).type.toBe<Effect.Effect<void, never, Scope.Scope>>()
  expect(events.observe).type.not.toBeCallableWith(Wrapped, () => Effect.asVoid(Db))
  expect(events.observe).type.not.toBeCallableWith(Asked, () => Effect.void)
})
