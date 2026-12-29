// A decision of several plugins, as an application writes it: `decision` uses only what core exports, and is no part of core.
import { expect } from "@effect/vitest"
import { type Duration, Effect, Exit, Fiber, Layer } from "effect"
import { Bridger, Event, type EventBus, Plugin } from "../src/index.js"
import { failureOf, installed, pass, settle } from "./support.js"
import { it, plants } from "./watched.js"

interface Refusal { readonly plugin: string; readonly code: string }
/** All are asked at once. One that fails, or has not answered within `limit`, refuses. */
const decision = <Payload>(id: string, limit: Duration.Input) => {
  const Asked = Event.parallel<Payload, Refusal | undefined>(id)
  return {
    /** `rule` gives the code of its refusal, or `undefined` to allow. */
    decide: (events: EventBus, plugin: string, rule: (payload: Payload) => Effect.Effect<string | undefined, unknown>) => events.on(Asked, (payload) => Effect.suspend(() => rule(payload)).pipe(
      Effect.timeoutOrElse({ duration: limit, orElse: () => Effect.succeed("timeout") }),
      Effect.catchCause((cause) => Effect.as(Effect.logWarning(`${plugin} could not decide ${id}`, cause), "failed")),
      Effect.map((code) => code === undefined ? undefined : { plugin, code })
    )),
    ask: (events: EventBus, payload: Payload) => Effect.map(events.parallel(Asked, payload), (answers) => {
      const refusals = answers.filter((answer) => answer !== undefined)
      return { allowed: refusals.length === 0, refusals }
    })
  }
}

const Discount = decision<{ readonly percent: number }>("shop/discount", "2 seconds")
const rule = (id: string, code: (percent: number) => Effect.Effect<string | undefined, unknown>) => Plugin.fromLayer({
  id, requires: [Bridger.Events], provides: [], build: Layer.effectDiscard(Effect.flatMap(Bridger.Events, (events) => Discount.decide(events, id, ({ percent }) => code(percent))))
})

it.effect("a decision of several plugins, with who refused and why, needs no more than a parallel event", () => Effect.gen(function* () {
  yield* plants("defects")
  const { host } = yield* installed([
    rule("limit", (n) => Effect.succeed(n > 20 ? "too-high" : undefined)), rule("margin", (n) => Effect.succeed(n > 30 ? "below-cost" : undefined)),
    rule("slow", (n) => n > 40 ? Effect.never : Effect.succeed(undefined)), rule("broken", (n) => n > 40 ? Effect.die("bug") : Effect.succeed(undefined))
  ])
  const ask = (percent: number) => host.use(Bridger.Events, (events) => Discount.ask(events, { percent }))
  expect(yield* ask(10)).toEqual({ allowed: true, refusals: [] })
  expect(yield* ask(35)).toEqual({ allowed: false, refusals: [{ plugin: "limit", code: "too-high" }, { plugin: "margin", code: "below-cost" }] })
  const asking = yield* Effect.forkChild(ask(50))
  yield* pass("2 seconds")
  expect(yield* Fiber.join(asking)).toEqual({ allowed: false, refusals: [{ plugin: "broken", code: "failed" }, { plugin: "limit", code: "too-high" }, { plugin: "margin", code: "below-cost" }, { plugin: "slow", code: "timeout" }] })
  // One that is removed while it decides gives no decision at all, which allows nothing.
  const cut = yield* Effect.forkChild(Effect.exit(ask(50)))
  yield* settle
  const removing = yield* Effect.forkChild(host.remove("slow", { drain: "1 second", onDrainTimeout: "revoke" }))
  yield* pass("1 second")
  yield* Fiber.join(removing)
  const exit = yield* Fiber.join(cut)
  expect([Exit.isFailure(exit), String(failureOf(exit))]).toEqual([true, "Error: a listener of shop/discount was removed during the dispatch"])
}))
