// BEH-BR-151: what is wrong with an interception is told in one line, and nothing passes that would be missed.
import { Context, Effect, type Ref, type Semaphore, Stream } from "effect"
import { expect, test } from "tstyche"
import { Interception, MandatoryInterception } from "../../src/index.js"

interface Shape {
  readonly save: (id: string) => Effect.Effect<void, "full">
  readonly find?: (id: string) => Effect.Effect<string>
  readonly get: <A>(of: A) => Effect.Effect<A>
  readonly size: number
  readonly on: { readonly close: (n: number) => Effect.Effect<void>; readonly closed: Stream.Stream<number> }
}
class Store extends Context.Service<Store, Shape>()("t/interception/Store") {}
class Sync extends Context.Service<Sync, { readonly has: (id: string) => boolean }>()("t/interception/Sync") {}
class Mixed extends Context.Service<Mixed, { readonly admin: { readonly clear: Effect.Effect<void>; readonly total: number } }>()("t/interception/Mixed") {}
class Lock extends Context.Service<Lock, { readonly lock: Semaphore.Semaphore }>()("t/interception/Lock") {}
class Held extends Context.Service<Held, { readonly at: Ref.Ref<number>; readonly add: Effect.Effect<void> }>()("t/interception/Held") {}
class Name extends Context.Service<Name, string>()("t/interception/Name") {}

test("each member has its own types, also an optional one, a generic one and one of a group", () => {
  Interception.make(Store, () => ({
    save: (next, id) => { expect(next).type.toBe<Shape["save"]>(); expect(id).type.toBe<string>(); return next(id) },
    find: (next, id) => { expect(id).type.toBe<string>(); return next(id) },
    get: (next, of) => next(of),
    on: { close: (next, n) => { expect(n).type.toBe<number>(); return next(n) }, closed: (next) => { expect(next).type.toBe<Stream.Stream<number>>(); return Stream.take(next, 1) } }
  }))
  Interception.every(Store, (next) => next)
  Interception.every(Held, (next) => next)
})
test("what cannot be changed", () => {
  // @ts-expect-error "svae is no member of the service: it would change nothing"
  Interception.make(Store, () => ({ svae: () => Effect.void }))
  // @ts-expect-error "size is a value, which nobody calls: use replace"
  Interception.make(Store, () => ({ size: () => 3 }))
  // @ts-expect-error "on.clsoe is no member of the service: it would change nothing"
  Interception.make(Store, () => ({ on: { clsoe: () => Effect.void } }))
  // @ts-expect-error is not assignable
  Interception.make(Store, () => ({ save: () => Effect.fail("another error") }))
})
test("what every would miss, and an answer that is not the one of the member", () => {
  // @ts-expect-error "has gives no Effect and no Stream, so every would miss it: use make"
  Interception.every(Sync, (next: never) => next)
  // @ts-expect-error "admin gives no Effect and no Stream, so every would miss it: use make"
  Interception.every(Mixed, (next: never) => next)
  // @ts-expect-error "lock gives no Effect and no Stream, so every would miss it: use make"
  MandatoryInterception.every(Lock, (next: never) => next)
  // @ts-expect-error "the service is a plain value, which nobody calls: use replace"
  Interception.every(Name, (next: never) => next)
  // @ts-expect-error is not assignable
  Interception.every(Store, () => Effect.void)
  // @ts-expect-error is not assignable
  Interception.every(Store, (next) => Effect.andThen(Effect.fail("no"), next))
})
test("an option that there is not", () => {
  // @ts-expect-error apliesTo
  MandatoryInterception.make(Store, () => ({}), { apliesTo: "plugins" })
  expect(Interception.make).type.not.toBeCallableWith(Store, () => ({}), { appliesTo: "plugins" })
})
