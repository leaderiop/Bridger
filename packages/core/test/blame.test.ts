// Whose defect it is, without a host: `asWorkOf` alone (references/core BEH-BR-142 and 168).
import { expect } from "@effect/vitest"
import { Cause, Effect, Exit, Stream } from "effect"
import { asWorkOf, nobodys, streamAsWorkOf } from "../src/internal/blame.js"
import { it } from "./watched.js"

/** Who was told of what, in order. */
const notes = () => {
  const told: Array<string> = [], by = (who: string) => (own: Cause.Cause<never>) => Effect.sync(() => { for (const { defect } of own.reasons.filter(Cause.isDieReason)) told.push(`${who}: ${defect instanceof Error ? defect.message : String(defect)}`) })
  return { told: () => told.splice(0), as: (who: string) => asWorkOf(by(who)), streamAs: (who: string) => streamAsWorkOf(by(who)) }
}
const bug = new Error("bug")

it.effect.each([{ defect: bug, text: "bug" }, { defect: "text", text: "text" }])("BEH-BR-168: a defect is told once, for the innermost whose work it leaves, and reaches the caller: $text", ({ defect, text }) => Effect.gen(function* () {
  const { as, streamAs, told } = notes()
  const deep = as("outer")(() => as("middle")(() => as("inner")(() => Effect.die(defect))))
  expect(yield* Effect.exit(deep)).toEqual(Exit.die(defect))
  expect(told()).toEqual([`inner: ${text}`])
  // The next call is another one, although the value is the same.
  yield* Effect.exit(deep)
  expect(told()).toEqual([`inner: ${text}`])
  const stream = streamAs("outer")(() => Stream.unwrap(as("effect")(() => Effect.succeed(streamAs("inner")(() => Stream.concat(Stream.make(1), Stream.die(defect)))))))
  for (const _ of [1, 2]) {
    expect(yield* Effect.exit(Stream.runDrain(stream))).toEqual(Exit.die(defect))
    expect(told()).toEqual([`inner: ${text}`])
  }
}))

it.effect("BEH-BR-168: one that somebody has caught on its way is still not that of whoever dies with it again, but another one is", () => Effect.gen(function* () {
  const { as, told } = notes(), inner = as("inner")(() => Effect.die(bug))
  yield* Effect.exit(as("outer")(() => Effect.catchDefect(inner, (defect) => Effect.die(defect))))
  expect(told()).toEqual(["inner: bug"])
  yield* Effect.exit(as("outer")(() => Effect.catchDefect(inner, () => Effect.die(new Error("while it cleaned up")))))
  expect(told()).toEqual(["inner: bug", "outer: while it cleaned up"])
  // Also when it is caught in the middle and goes on from a third.
  yield* Effect.exit(as("outer")(() => Effect.andThen(Effect.exit(as("middle")(() => inner)), as("third")(() => Effect.die(bug)))))
  expect(told()).toEqual(["inner: bug", "third: bug"])
}))

it.effect("BEH-BR-168: what comes out of `next` is not that of who runs it, but is that of who asked for it", () => Effect.gen(function* () {
  const { as, told } = notes(), service = (own: Effect.Effect<never>) => as("extension")((passedOn) => Effect.tapCause(own, passedOn))
  yield* Effect.exit(service(Effect.die(bug)))
  expect(told()).toEqual([])
  yield* Effect.exit(as("caller")(() => service(Effect.die(bug))))
  expect(told()).toEqual(["caller: bug"])
  yield* Effect.exit(as("caller")(() => service(as("deeper")(() => Effect.die(bug)))))
  expect(told()).toEqual(["deeper: bug"])
}))

it.effect("BEH-BR-142: what is nobody's mistake is told to nobody, and a failure or an interruption is no defect", () => Effect.gen(function* () {
  const { as, told } = notes()
  expect(yield* Effect.exit(as("outer")(() => as("inner")(() => nobodys(bug))))).toEqual(Exit.die(bug))
  yield* Effect.exit(as("outer")(() => Effect.fail("an answer")))
  yield* Effect.exit(as("outer")(() => Effect.interrupt))
  expect(told()).toEqual([])
  yield* Effect.exit(as("outer")(() => Effect.failCause(Cause.combine(Cause.fail("an answer"), Cause.die(bug)))))
  expect(told()).toEqual(["outer: bug"])
}))
