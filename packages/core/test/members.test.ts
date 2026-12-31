// Standing in front of a service without anybody noticing (BEH-BR-275, 282).
import { expect, it } from "@effect/vitest"
import { Context, Effect, Exit, Schema } from "effect"
import { copyable, isService, membersOf, methodsOf, runningAs, viewOf } from "../src/internal/members.js"
import { field, untyped } from "./support.js"
import { stock } from "./calls.js"

const plain = { method: (_name: string, method: (...args: ReadonlyArray<unknown>) => unknown) => (args: ReadonlyArray<unknown>) => method(...args) }

const mark: unique symbol = Symbol("s")
it("the members are those of the object and of its classes, by name", () => {
  class Base { constructor(readonly own = 1) {} hidden() { return 1 } }
  class Kind extends Base { [mark] = 1; get read(): number { throw new Error("not now") } override hidden() { return 2 } }
  expect([...membersOf(new Kind())].sort()).toEqual(["hidden", "own", "read"])
  expect([...methodsOf(new Kind()).keys()]).toEqual(["hidden"])
  expect([...membersOf(Object.create(null))]).toEqual([])
  for (const none of ["text", undefined, null, () => 1]) expect([...membersOf(none)]).toEqual([])
})

it("a service is what can be called or run; a value of the language is none", () => {
  for (const service of [stock(), { f: () => 1 }, { now: Effect.void }, () => 1]) expect(isService(service)).toBe(true)
  for (const value of ["text", 1, undefined, null, [() => 1], new Map(), new Date(), Promise.resolve(), { x: 1 }, Effect.void, Exit.void]) expect(isService(value)).toBe(false)
})

it("a view is the service to all who use it: class, state, identity of methods, symbols, writes", () => {
  const called: Array<string> = [], real = stock()
  const view = viewOf(real, { method: (name, method) => (args) => { called.push(name); return Reflect.apply(method, real, args) } })
  expect(view).toBeInstanceOf(real.constructor)
  expect([view.site, view.has("x"), view.get === view.get, view.get.name]).toEqual(["north", true, true, "get"])
  Reflect.set(view, "site", "south")
  expect([real.site, Effect.runSync(view.total), Effect.runSync(view.get("x"))]).toEqual(["south", 5, "south:x"])
  // `adjust` calls `get` of the service itself.
  Effect.runSync(view.adjust("x"))
  expect(called).toEqual(["has", "get", "adjust"])
  const list = { size: 1, *[Symbol.iterator]() { yield this.size }, f: () => 1 }, shown = viewOf(list, plain)
  expect([[...shown], Object.keys(shown)]).toEqual([[1], ["size", "f"]])
})

it("a copy of a view has all of the service, also what its classes give it, but not what an object hides itself", () => {
  const real = stock()
  expect(Object.keys(Object.assign({}, viewOf(real, plain))).sort()).toEqual([...membersOf(real)].sort())
  const hiding = Object.defineProperty({ f: () => 1 }, "secret", { value: () => 2 })
  expect(Object.keys(viewOf(hiding, plain))).toEqual(["f"])
})

it("what is no service, or stands in front of one already, stays itself; no copyable one can be changed", () => {
  const literal = { f: () => 1 }, real = stock(), view = copyable(literal)
  expect(() => Reflect.set(view, "f", () => 2)).toThrow("f of a service cannot be replaced, as all who use the service would get that: make a copy, { ...service, f }")
  expect(() => Object.assign(view, { more: 1 })).toThrow(TypeError)
  expect([literal.f(), { ...view, f: () => 2 }.f()]).toEqual([1, 2])
  for (const same of ["text", new Date(0), viewOf(real, plain)]) expect(copyable(same)).toBe(same)
  expect(Object.keys(Object.assign({}, copyable(real))).sort()).toEqual([...membersOf(real)].sort())
  expect(copyable(real)).toBeInstanceOf(real.constructor)
})

it("what is no object is left alone, and a function is one method", () => {
  expect(viewOf("text", plain)).toBe("text")
  const twice = Object.assign((n: number) => n * 2, { unit: "x" }), names: Array<string> = []
  const view = viewOf(twice, { method: (name, method) => (args) => { names.push(name); return method(...args) } })
  expect([view(2), view.unit, names]).toEqual([4, "x", [""]])
  class Key extends Context.Service<Key, number>()("test/Key") {}
  expect(viewOf({ Key }, plain).Key).toBe(Key)
})

it("an effect that is more than that stays what it is, and runs what it is told to", () => {
  class Problem extends Schema.TaggedError<Problem>()("Problem", { why: Schema.String }) {}
  const problem = new Problem({ why: "w" }), form = runningAs(problem, Effect.succeed(5))
  expect(form).toBeInstanceOf(Problem)
  expect(field(form, "why")).toBe("w")
  expect(Effect.runSyncWith(Context.empty())(untyped<Effect.Effect<unknown>>(Effect.gen(function* () { return [yield* form, 1] })))).toEqual([5, 1])
  const run = Effect.succeed(1)
  expect(runningAs(Effect.suspend(() => run), run)).toBe(run)
  expect(runningAs(Exit.void, run)).toBe(run)
})
