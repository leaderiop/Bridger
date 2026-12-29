// A host whose steps and waits go on only when the test says so: the smallest scheduler that shows that the core can be stepped (BEH-BR-177, 178). Not the `TestHost`.
import { Deferred, Effect, Exit, Scope } from "effect"
import { Bridger } from "../src/index.js"
import { CurrentScheduler, type Scheduler } from "../src/Scheduler.js"
import { closeAfter } from "./watched.js"

/** `isReady`: what it waits for has come, if it is a wait. */
interface Item { readonly name: string; readonly isReady: () => boolean; readonly goOn: Deferred.Deferred<void> }

/** All goes on at once until `hold`, so that a test can bring its host where it wants it. */
export const held = (options?: Bridger.BridgerOptions) => Effect.gen(function* () {
  const items: Array<Item> = []
  let isHolding = false
  const drop = (item: Item) => Effect.sync(() => { const at = items.indexOf(item); if (at >= 0) items.splice(at, 1) })
  /** Listed for as long as `run` takes, in order of arrival. */
  const listed = <A>(name: string, isReady: () => boolean, run: (goesOn: Effect.Effect<void>) => Effect.Effect<A>) => Effect.suspend(() => {
    if (!isHolding) return run(Effect.void)
    const item: Item = { name, isReady, goOn: Deferred.makeUnsafe() }
    items.push(item)
    return Effect.ensuring(run(Deferred.await(item.goOn)), drop(item))
  })
  const scheduler: Scheduler = {
    begins: (kind, { id }) => listed(`${kind} ${id}`, () => true, (goesOn) => goesOn),
    waits: (on, waiter, wait) => Effect.suspend(() => {
      let hasCome = false
      return listed(`${waiter.id} waits for ${on.id}`, () => hasCome, (goesOn) => Effect.tap(wait, () => { hasCome = true; return goesOn }))
    })
  }
  const scope = yield* Scope.make(), host = yield* Bridger.make(options).pipe(Scope.provide(scope), Effect.provideService(CurrentScheduler, scheduler))
  const letGo = Effect.suspend(() => { isHolding = false; return Effect.forEach([...items], ({ goOn }) => Deferred.succeed(goOn, undefined), { discard: true }) })
  // A test cannot step the end of its own scope.
  yield* closeAfter(Effect.andThen(letGo, Scope.close(scope, Exit.void)))

  const sight = Effect.map(host.snapshot, ({ revision }) => [revision, ...items.map(({ isReady, name }) => `${name} ${isReady()}`)].join())
  /** Until nothing that can be seen has changed for 64 turns. */
  const settled = Effect.gen(function* () {
    for (let last = yield* sight, quiet = 0; quiet < 64; quiet++) {
      yield* Effect.yieldNow
      const now = yield* sight
      if (now !== last) { last = now; quiet = 0 }
    }
  })
  const pending = Effect.map(settled, () => items.map(({ name }) => name))
  /** Lets one item go on: the first that can, or the first that can of those named `name`. Yields which one it was. */
  const step = (name?: string) => Effect.gen(function* () {
    yield* settled
    const item = items.find((x) => x.isReady() && (name === undefined || x.name === name))
    if (!item) return undefined
    yield* drop(item)
    yield* Deferred.succeed(item.goOn, undefined)
    yield* settled
    return item.name
  })
  /** Steps until nothing can go on without the clock or a lease, and yields what it has stepped. */
  const all = Effect.gen(function* () {
    const names: Array<string> = []
    for (let name = yield* step(); name !== undefined; name = yield* step()) names.push(name)
    return names
  })
  return { host, hold: Effect.sync(() => { isHolding = true }), pending, step, all }
})
