// Something that the host relies on fails: the clock or the logger (BEH-BR-107).
import { expect } from "@effect/vitest"
import { Clock, Effect, Logger } from "effect"
import { changed } from "./support.js"

type Part = "time" | "sleep" | "logger"
/** Runs a test in which the next use of one part dies, or as many as it says, once it is told to. */
export const breaking = <E, R>(test: (breaks: (part: Part, times?: number) => void) => Effect.Effect<void, E, R>) => Effect.gen(function* () {
  const real = yield* Clock.Clock
  let broken: Part | undefined, left = 0, used = false
  const use = (part: Part) => {
    if (broken !== part) return
    used = true
    if (--left === 0) broken = undefined
    throw new Error("out of order")
  }
  const after = <X>(part: Part, work: Effect.Effect<X>) => Effect.andThen(Effect.sync(() => { use(part) }), work)
  const clock = changed(real, { currentTimeMillis: after("time", real.currentTimeMillis), currentTimeMillisUnsafe: () => { use("time"); return real.currentTimeMillisUnsafe() }, sleep: (time) => after("sleep", real.sleep(time)) })
  yield* test((part, times = 1) => { broken = part; left = times }).pipe(Effect.provideService(Clock.Clock, clock), Effect.provide(Logger.layer([Logger.make(() => { use("logger") })])))
  expect(used, "nothing broke").toBe(true)
  expect(left === Infinity || left === 0, "it broke less often than it was told to").toBe(true)
})
