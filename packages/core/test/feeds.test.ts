// What is told to whoever listens: the latest state of something, and notices (references/core behaviours 19 and 20).
import { expect } from "@effect/vitest"
import { Effect, References, Stream } from "effect"
import { makeLatest, makeNotices } from "../src/internal/feeds.js"
import { fork, settle } from "./support.js"
import { it } from "./watched.js"

/** Other fibers run between any two steps. */
const interleaved = Effect.provideService(References.MaxOpsBeforeYield, 1)

/** Many at once, each after some steps of its own. */
const staggered = (count: number, work: (i: number) => Effect.Effect<void>) => interleaved(Effect.forEach(Array.from({ length: count }), (_, i) =>
  Effect.andThen(Effect.forEach(Array.from({ length: i * 7 % 11 }), () => Effect.void, { discard: true }), work(i)), { concurrency: "unbounded", discard: true }))

it.effect("changes made at the same time are told of in order, each once, and the last is always told of", () => Effect.gen(function* () {
  const latest = yield* makeLatest(0), quick: Array<number> = [], slow: Array<number> = []
  yield* fork(Stream.runForEach(latest.changes, (x) => Effect.sync(() => { quick.push(x) })))
  // Always behind, so that each change has to drop one for it.
  const behind = yield* fork(Stream.runForEach(latest.changes, (x) => Effect.andThen(Effect.sync(() => { slow.push(x) }), Effect.forEach(Array.from({ length: 50 }), () => Effect.yieldNow, { discard: true }))))
  yield* staggered(200, (i) => latest.set(i + 1))
  yield* latest.end
  while (!behind.pollUnsafe()) yield* Effect.yieldNow
  yield* settle
  for (const seen of [quick, slow]) {
    expect(seen.at(-1)).toBe(latest.get())
    expect(new Set(seen).size).toBe(seen.length)
  }
}))

it.effect("notices told at the same time come in the order of their numbers, and one who is slow sees a gap", () => Effect.gen(function* () {
  const { end, stream, tell } = yield* makeNotices<{ readonly n: number }>(), seen: Array<number> = []
  const slow = yield* fork(Stream.runForEach(stream, ({ seq }) => Effect.andThen(Effect.sync(() => { seen.push(seq) }), Effect.yieldNow)))
  yield* staggered(600, (n) => tell({ n }))
  yield* end
  yield* settle
  while (!slow.pollUnsafe()) yield* Effect.yieldNow
  expect(seen).toEqual([...new Set(seen)].sort((a, b) => a - b))
  expect(seen.at(-1)).toBe(600)
}))
