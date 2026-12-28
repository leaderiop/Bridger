// What the compiler must allow and refuse of the event bus.
import { Context, Effect, Option, Scope } from "effect"
import { expect, test } from "tstyche"
import { Event, type EventBus } from "../../src/index.js"

const Told = Event.make<[id: string, n: number]>()("a/told", { mode: "emit" })
const Asked = Event.make<[id: string], number, "no">()("a/asked", { mode: "parallel", concurrency: 2, failure: "settle" })
const Found = Event.make<[], string | null | undefined, "no">()("a/found", { mode: "serial" })
const Wrapped = Event.make<[id: string], number, "no">()("a/wrapped", { mode: "waterfall" })
declare const events: EventBus
class Db extends Context.Service<Db, string>()("a/Db") {}

test("an event has one mode, and only parallel has options", () => {
  const make = Event.make<[]>()
  expect(make).type.not.toBeCallableWith("a/b")
  expect(make).type.not.toBeCallableWith("a/b", {})
  expect(make).type.not.toBeCallableWith("a/b", { mode: "bail" })
  expect(make).type.not.toBeCallableWith("a/b", { mode: "emit", concurrency: 2 })
  expect(make).type.not.toBeCallableWith("a/b", { mode: "parallel", failure: "ignore" })
})
test("each event is dispatched its own way", () => {
  expect(events.emit(Told, "x", 1)).type.toBe<Effect.Effect<void>>()
  expect(events.parallel(Asked, "x")).type.toBe<Effect.Effect<ReadonlyArray<number>, "no">>()
  expect(events.serial(Found)).type.toBe<Effect.Effect<Option.Option<string | null>, "no">>()
  expect(events.waterfall(Wrapped, ["x"], Effect.succeed(1))).type.toBe<Effect.Effect<number, "no">>()
  expect(events.emit).type.not.toBeCallableWith(Asked, "x")
  expect(events.parallel).type.not.toBeCallableWith(Found)
  expect(events.serial).type.not.toBeCallableWith(Asked, "x")
  expect(events.waterfall).type.not.toBeCallableWith(Asked, ["x"], Effect.succeed(1))
  expect(events.emit).type.not.toBeCallableWith(Told, "x")
  expect(events.waterfall).type.not.toBeCallableWith(Wrapped, ["x"], Effect.fail("other"))
})
test("a listener fits its event, and needs nothing", () => {
  expect(events.on(Told, () => Effect.void)).type.toBe<Effect.Effect<void, never, Scope.Scope>>()
  expect(events.on(Told, (id, n) => { expect(id).type.toBe<string>(); expect(n).type.toBe<number>(); return Effect.void })).type.toBe<Effect.Effect<void, never, Scope.Scope>>()
  expect(events.on).type.toBeCallableWith(Asked, () => Effect.fail("no" as const))
  expect(events.on).type.not.toBeCallableWith(Asked, () => Effect.fail("other" as const))
  expect(events.on).type.not.toBeCallableWith(Asked, () => Effect.succeed("one"))
  expect(events.on).type.not.toBeCallableWith(Asked, (n: number) => Effect.succeed(n))
  expect(events.on).type.not.toBeCallableWith(Told, () => Effect.asVoid(Db))
  expect(events.on).type.not.toBeCallableWith(Wrapped, () => Effect.succeed(1))
})
test("around is for waterfall, and says its role", () => {
  expect(events.around(Wrapped, ([id], next) => { expect(id).type.toBe<string>(); return next }, { role: "observe" })).type.toBe<Effect.Effect<void, never, Scope.Scope>>()
  expect(events.around).type.not.toBeCallableWith(Wrapped, () => Effect.succeed(1))
  expect(events.around).type.not.toBeCallableWith(Wrapped, () => Effect.succeed(1), { priority: 1 })
  expect(events.around).type.not.toBeCallableWith(Asked, () => Effect.succeed(1), { role: "decide" })
})
