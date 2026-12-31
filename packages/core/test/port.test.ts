// How the host asks a port of the application (BEH-BR-188, 221 and 274), without a host: what a port's answer comes to, and when the wait for it ends.
import { expect } from "@effect/vitest"
import { Clock, Context, Deferred, Duration, Effect, Fiber, Option } from "effect"
import { Annotation, Annotations, CurrentActor, CurrentAnnotations, GateRefused } from "../src/index.js"
import { wiredIn } from "../src/CodeContext.js"
import { askPort, type Asking } from "../src/Port.js"
import { ann, fork, pass, settle } from "./support.js"
import { it, plants } from "./watched.js"

class Given extends Context.Service<Given, string>()("test/Given") {}
class Callers extends Context.Service<Callers, string>()("test/Callers") {}
const asking = (question: Asking<unknown, GateRefused>["question"], more: Partial<Asking<unknown, GateRefused>> = {}) => askPort(wiredIn(Context.make(Given, "given"))(undefined), {
  as: { kind: "fingerprinter" }, question, isRefusal: (error) => error instanceof GateRefused, timeout: "forever", deadlineOf: Annotations.empty, ...more
})
const dueIn = (millis: number) => Effect.map(Clock.currentTimeMillis, (now) => Annotations.add(Annotations.empty, Annotation.Deadline, { at: now + millis }))
const second = Duration.seconds(1)

it.effect("each ask ends in one of four ways, and never fails", () => Effect.gen(function* () {
  const refusal = new GateRefused({ reason: "no" })
  expect(yield* asking(() => Effect.succeed("yes"))).toEqual({ outcome: "answered", value: "yes" })
  expect(yield* asking(() => Effect.fail(refusal))).toEqual({ outcome: "refused", refusal })
  const broken = [() => Effect.die("broken"), () => Effect.fail("no refusal"), () => Effect.interrupt, () => { throw new Error("broken") }]
  for (const question of broken) expect(yield* asking(question)).toMatchObject({ outcome: "defect" })
  expect(yield* asking(() => Effect.never, { timeout: Duration.zero })).toEqual({ outcome: "timed out" })
}))

it.effect("the wait ends with the earlier of the limit and the deadline, and one that has passed asks nobody", () => Effect.gen(function* () {
  let asked = 0
  const never = () => Effect.suspend(() => { asked++; return Effect.never })
  const waits: ReadonlyArray<readonly [Partial<Asking<unknown, GateRefused>>, number]> = [
    [{ timeout: second }, 1000], [{ timeout: second, deadlineOf: yield* dueIn(400) }, 400], [{ timeout: second, deadlineOf: yield* dueIn(9000) }, 1000]]
  const ends = yield* Effect.forEach(waits, ([more, after]) => Effect.map(fork(asking(never, more)), (fiber) => ({ fiber, after })))
  for (const [passed, over] of [[399, []], [1, [400]], [599, [400]], [1, [1000, 400, 1000]]] as const) {
    yield* pass(passed)
    expect(ends.filter(({ fiber }) => fiber.pollUnsafe() !== undefined).map(({ after }) => after)).toEqual(over)
  }
  for (const { fiber } of ends) expect(yield* Effect.flatten(Fiber.join(fiber))).toEqual({ outcome: "timed out" })
  expect(asked).toBe(3)
  expect(yield* asking(never, { deadlineOf: yield* dueIn(0) })).toEqual({ outcome: "timed out" })
  expect(asked).toBe(3)
}))

it.effect("nobody waits for a port that does not let itself be interrupted, and what it says later has no effect", () => Effect.gen(function* () {
  yield* plants("fibers")
  const late = yield* Deferred.make<string>(), done: Array<string> = []
  const stubborn = () => Effect.uninterruptible(Effect.tap(Deferred.await(late), (said) => Effect.sync(() => { done.push(said) })))
  const timed = yield* fork(asking(stubborn, { timeout: second })), left = yield* fork(asking(stubborn))
  yield* Effect.forkChild(asking(() => Effect.uninterruptible(Effect.never), { timeout: second }))
  yield* Fiber.interrupt(left)
  yield* pass("1 second")
  const outcome = yield* Effect.flatten(Fiber.join(timed))
  yield* Deferred.succeed(late, "yes")
  yield* settle
  expect([outcome, done]).toEqual([{ outcome: "timed out" }, ["yes", "yes"]])
}))

it.effect("the port has the services that it was given with, and none of the caller's", () => Effect.gen(function* () {
  const answer = yield* asking(() => Effect.gen(function* () {
    return [Option.isSome(yield* Effect.serviceOption(Given)), Option.isSome(yield* Effect.serviceOption(Callers)), (yield* CurrentActor).id, (yield* CurrentAnnotations).keys]
  }), { as: { kind: "policy", annotations: yield* dueIn(5) } }).pipe(Effect.provideService(Callers, "caller's"), Effect.provideService(CurrentActor, ann))
  expect(answer).toEqual({ outcome: "answered", value: [true, false, "bridger:unattributed", [Annotation.Deadline.id]] })
}))
