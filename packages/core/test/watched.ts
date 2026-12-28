// `it` for tests of a host: whatever else a test looks at, a host that closes leaves no fiber behind, and no defect that nobody hears of.
import { expect, it as plain, type Vitest } from "@effect/vitest"
import { Cause, Context, Effect, Exit, Fiber, FiberDiagnostics, type Scope } from "effect"
import { TestClock } from "effect/testing"

type Left = "fibers" | "defects"
const Watched = Context.Reference<{ readonly closes: Array<Effect.Effect<void>>; readonly planted: Set<Left> }>("test/Watched", { defaultValue: () => ({ closes: [], planted: new Set() }) })

/** Closes a host once the test is over, unless the test did. */
export const closeAfter = (close: Effect.Effect<void>) => Effect.map(Watched, ({ closes }) => { closes.push(close) })
/** Says that code of the test itself never ends, or dies in a fiber that nobody joins. Then it has to, or the test fails. */
export const plants = (left: Left) => Effect.map(Watched, ({ planted }) => { planted.add(left) })

const watched = <X, E, R>(test: Effect.Effect<X, E, R>): Effect.Effect<X, E, R> => Effect.gen(function* () {
  const closes: Array<Effect.Effect<void>> = [], seen = FiberDiagnostics.makeUnsafe(), mine = { closes, planted: new Set<Left>() }
  const exit = yield* test.pipe(Effect.provideService(Watched, mine), Effect.withSupervisor(seen), Effect.exit)
  if (Exit.isFailure(exit)) return yield* exit
  const closing = yield* Effect.forkChild(Effect.forEach(mine.closes, Effect.exit, { concurrency: "unbounded", discard: true }))
  yield* FiberDiagnostics.settle(seen)
  // Longer than every limit that a close has by default.
  for (let i = 0; i < 8; i++) yield* Effect.andThen(TestClock.adjust("2 minutes"), FiberDiagnostics.settle(seen))
  expect(closing.pollUnsafe(), "a host does not close").toBeDefined()
  yield* Fiber.join(closing)
  const left: Record<Left, ReadonlyArray<string>> = {
    fibers: FiberDiagnostics.snapshotUnsafe(seen).map(({ _tag }) => _tag),
    defects: FiberDiagnostics.unjoinedDefectsUnsafe(seen).map(({ cause }) => Cause.pretty(cause))
  }
  for (const what of ["fibers", "defects"] as const) {
    if (mine.planted.has(what)) expect(left[what], `the test says that it leaves ${what}`).not.toEqual([])
    else expect(left[what], `left behind: ${what}`).toEqual([])
  }
  return yield* exit
})

type Tester = Vitest.Tester<Scope.Scope>
const one: Vitest.Test<Scope.Scope> = (name, self, options) => plain.effect(name, (context) => watched(self(context)), options)
const each: Tester["each"] = (cases) => (name, self, options) => plain.effect.each(cases)(name, (x, context) => watched(self(x, context)), options)
const effect: Tester = Object.assign(one, plain.effect, { each })
export const it: typeof plain = new Proxy(plain, { get: (target, key): unknown => key === "effect" ? effect : Reflect.get(target, key) })
