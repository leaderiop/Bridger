// BEH-BR-151: an interception changes members and leaves the rest of the service as it is, stands in front of every one, or gives something else.
import { expect, it } from "@effect/vitest"
import { Cause, Context, Effect, Exit, Layer, Ref, Stream } from "effect"
import { Bridger, Interception, MandatoryInterception, Plugin } from "../src/index.js"

interface StoreShape {
  readonly save: (id: string) => Effect.Effect<void, "full">
  readonly has: (id: string) => boolean
  readonly size: number
  readonly count: Effect.Effect<number>
  readonly ids: Stream.Stream<string>
  readonly from: (start: number) => Stream.Stream<string>
  readonly find?: (id: string) => Effect.Effect<string>
  readonly admin: { readonly clear: (why: string) => Effect.Effect<string>; readonly total: Effect.Effect<number> }
}
class Store extends Context.Service<Store, StoreShape>()("members/Store") {}
class Live implements StoreShape {
  readonly #ids: Array<string> = []
  get size() { return this.#ids.length }
  save(id: string) { return Effect.sync(() => { this.#ids.push(id) }) }
  has(id: string) { return this.#ids.includes(id) }
  readonly count = Effect.sync(() => this.#ids.length)
  readonly ids = Stream.suspend(() => Stream.fromIterable(this.#ids))
  from(start: number) { return Stream.suspend(() => Stream.fromIterable(this.#ids.slice(start))) }
  find(id: string) { return Effect.succeed(`found ${id}`) }
  readonly admin = { clear: (why: string) => Effect.succeed(`cleared: ${why}`), total: Effect.succeed(5) }
}
/** The same without a method that answers at once. */
type AsyncShape = Omit<StoreShape, "has">
class Async extends Context.Service<Async, AsyncShape>()("members/Async") {}
class Name extends Context.Service<Name, string>()("members/Name") {}
const store = Plugin.define({ id: "store", provides: { store: Store, async: Async, name: Name } }, () => Effect.sync(() => { const live = new Live(); return { store: live, async: live, name: "plain" } }))

/** What the compiler would refuse, for what is told without it. */
function mistyped<A>(value: unknown): A
function mistyped(value: unknown) { return value }
const using = <I, A>(interceptions: ReadonlyArray<Interception<unknown>>, key: Context.Key<I, A>, run: (service: A) => Effect.Effect<void, unknown>, id = "user") => Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install(store)
  yield* host.install(Plugin.define({ id, requires: [key] }, () => Effect.flatMap(key, run)), { interceptions })
}).pipe(Effect.scoped, Effect.provide(Layer.empty))

it.effect("changes what it names, and leaves the rest as it is, down to a getter and an optional member", () => {
  const said: Array<string> = []
  return using([Interception.make(Store, () => ({ save: Effect.fnUntraced(function* (next, id) { said.push(id); yield* next(id) }) }))], Store, Effect.fnUntraced(function* (service) {
    yield* service.save("a")
    yield* service.save("b")
    expect([said, service.size, service.has("a"), yield* service.count, yield* service.find?.("a") ?? Effect.void, service.save === service.save]).toStrictEqual([["a", "b"], 2, true, 2, "found a", true])
  }))
})

it.effect("changes a method of any kind, an Effect, a Stream and a member of a group", () => using([Interception.make(Store, () => ({
  has: (next, id) => !next(id), count: (next) => Effect.map(next, (n) => n * 10), ids: (next) => Stream.map(next, (x) => `#${x}`), from: (next, start) => next(start + 1), admin: { clear: (next, why) => next(`${why}!`) }
}))], Store, Effect.fnUntraced(function* (service) {
  yield* Effect.all([service.save("a"), service.save("b")])
  expect([service.has("a"), yield* service.count, yield* Stream.runCollect(service.ids), yield* Stream.runCollect(service.from(0)), yield* service.admin.clear("x"), yield* service.admin.total])
    .toStrictEqual([false, 20, ["#a", "#b"], ["b"], "cleared: x!", 5])
})))

it.effect("keeps what stands around the changes for each plugin by itself, and gives it the service and the plugin", () => {
  const said: Array<string> = [], limit = Interception.make(Store, ({ id }, { count }) => {
    let calls = 0
    return { save: Effect.fn("limit")(function* (next, item) { if (++calls > 1) return yield* Effect.fail("full" as const); said.push(`${id} ${yield* count}`); yield* next(item) }) }
  }, { id: "limit" })
  expect(limit.id).toBe("limit")
  return Effect.gen(function* () {
    const host = yield* Bridger.make({ interceptions: [limit] }), seen: Array<string> = []
    yield* host.install(store)
    for (const id of ["a", "b"]) yield* host.install(Plugin.define({ id, requires: [Store] }, Effect.fnUntraced(function* () {
      const { save } = yield* Store
      yield* save("x")
      seen.push(yield* Effect.flip(save("y")))
    })))
    expect([said, seen]).toStrictEqual([["a 0", "b 1"], ["full", "full"]])
  }).pipe(Effect.scoped)
})

it.effect("the later one is outside of the one before it", () => {
  const said: Array<string> = [], by = (name: string) => Interception.make(Store, () => ({ save: (next, id) => Effect.andThen(Effect.sync(() => { said.push(`${name} ${id}`) }), next(id + name)) }))
  return using([by("1"), by("2")], Store, (service) => Effect.andThen(service.save("x"), Effect.sync(() => { expect([said, service.has("x21")]).toStrictEqual([["2 x", "1 x2"], true]) })))
})

it.effect("every stands in front of all members, also of a group, and tells which, with what and for whom", () => {
  const said: Array<string> = [], log = Interception.every(Async, Effect.fnUntraced(function* (next, { args, consumer, member }) {
    said.push(`${consumer.id} ${member}(${args.join()})`)
    const answer = yield* next
    said.push(`after ${member}`)
    return answer
  }))
  return using([log], Async, Effect.fnUntraced(function* (service) {
    yield* service.save("a")
    expect([yield* service.count, yield* Stream.runCollect(service.ids), yield* Stream.runCollect(service.from(0)), yield* service.find?.("a") ?? Effect.void, yield* service.admin.clear("x"), yield* service.admin.total, service.size]).toStrictEqual([1, ["a"], ["a"], "found a", "cleared: x", 5, 1])
    expect(said.filter((x) => !x.startsWith("after"))).toStrictEqual(["user save(a)", "user count()", "user ids()", "user from(0)", "user find(a)", "user admin.clear(x)", "user admin.total()"])
    expect(said).toHaveLength(14)
  }))
})

it.effect("every may refuse a call, and then the member does not run; a Stream does not begin", () => {
  const closed = Interception.every(Async, (next, { member }) => member === "count" ? next : Effect.die(`no ${member}`))
  return using([closed], Async, Effect.fnUntraced(function* (service) {
    const no: ReadonlyArray<Exit.Exit<unknown, unknown>> = [yield* Effect.exit(service.save("a")), yield* Effect.exit(Stream.runCollect(service.ids))]
    expect(no.map((x) => Exit.isFailure(x) && Cause.squash(x.cause))).toStrictEqual(["no save", "no ids"])
    expect(yield* service.count).toBe(0)
  }))
})

it.effect("every does not miss a call without a word, where the types could not tell", () => {
  return using([Interception.every(mistyped<Context.Key<Store, AsyncShape>>(Store), (next) => next)], Store, (service) => Effect.sync(() => { expect(() => service.has("a")).toThrow("has of members/Store returned no Effect and no Stream, so an interception of every member has missed that call") }))
})

it.effect("neither misses a member that is another object than its type says", () => Effect.gen(function* () {
  class Admin { clear(why: string) { return Effect.succeed(why) } readonly total = Effect.succeed(1) }
  const async: AsyncShape = { save: () => Effect.void, from: () => Stream.empty, count: Effect.succeed(1), ids: Stream.empty, size: 0, admin: new Admin() }
  const hidden = Plugin.define({ id: "hidden", provides: { async: Async } }, () => Effect.succeed({ async }))
  const told = (interception: Interception<unknown>) => Effect.gen(function* () {
    const host = yield* Bridger.make()
    yield* host.install(hidden)
    return String(yield* Effect.flip(host.install(Plugin.define({ id: "user", requires: [Async] }, () => Effect.void), { interceptions: [interception] })))
  }).pipe(Effect.scoped)
  expect(yield* told(Interception.every(Async, (next) => next))).toContain("admin of members/Async does something and is no object literal")
  expect(yield* told(Interception.make(Async, () => ({ admin: { clear: (next, why) => next(why) } })))).toContain("an interception cannot stand in front of admin of members/Async")
  expect(yield* told(Interception.make(mistyped<Context.Key<Store, { readonly size: () => Effect.Effect<number> }>>(Async), () => ({ size: (next) => next() })))).toContain("size of members/Async, as that is nothing that is called")
}))

it.effect("a value of the library beside the methods is left as it is", () => Effect.gen(function* () {
  class Counter extends Context.Service<Counter, { readonly at: Ref.Ref<number>; readonly add: Effect.Effect<void> }>()("members/Counter") {}
  const host = yield* Bridger.make({ interceptions: [Interception.every(Counter, (next) => Effect.andThen(next, next))] })
  yield* host.install(Plugin.define({ id: "counter", provides: { counter: Counter } }, Effect.fnUntraced(function* () { const at = yield* Ref.make(0); return { counter: { at, add: Ref.update(at, (n) => n + 1) } } })))
  let seen = 0
  yield* host.install(Plugin.define({ id: "user", requires: [Counter] }, Effect.fnUntraced(function* () { const { add, at } = yield* Counter; yield* add; seen = yield* Ref.get(at) })))
  expect(seen).toBe(2)
}).pipe(Effect.scoped))

it.effect("replace gives something else, also for a plain value, for which the others fail the plugin", () => Effect.gen(function* () {
  yield* using([Interception.replace(Name, (name, { id }) => `${id}: ${name}`)], Name, (name) => Effect.sync(() => { expect(name).toBe("user: plain") }))
  for (const bad of [Interception.make(mistyped<Context.Key<Store, StoreShape>>(Name), () => ({})), Interception.every(mistyped<Context.Key<Async, AsyncShape>>(Name), (next) => next)]) {
    const failed = yield* Effect.flip(using([bad], Name, () => Effect.void))
    expect(String(failed)).toContain("an interception of members/Name is for its members, and it is a plain value: use replace")
  }
}))

it.effect("a mandatory one of each kind reaches the application too, unless it is for plugins alone", () => Effect.gen(function* () {
  const said: Array<string> = [], who = (x: { readonly kind: string }) => Effect.sync(() => { said.push(x.kind) })
  const host = yield* Bridger.make({ mandatoryInterceptions: [
    MandatoryInterception.make(Store, (consumer) => ({ save: Effect.fnUntraced(function* (next, id) { yield* who(consumer); yield* next(id) }) }), { id: "make" }),
    MandatoryInterception.make(Store, () => ({ save: () => Effect.die("only for plugins") }), { appliesTo: "plugins" }),
    MandatoryInterception.every(Async, (next, { consumer }) => Effect.andThen(who(consumer), next)),
    MandatoryInterception.replace(Name, (name, consumer) => `${consumer.kind} ${name}`)
  ] })
  yield* host.install(store)
  yield* host.use(Store, (x) => x.save("a"))
  yield* host.use(Async, (x) => x.save("a"))
  expect([said, yield* host.use(Name, Effect.succeed)]).toStrictEqual([["application", "application"], "application plain"])
}).pipe(Effect.scoped))
