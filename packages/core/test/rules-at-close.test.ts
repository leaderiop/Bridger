// What a `check` needs while the host closes, and once it has (references/core BEH-BR-142 and 105): a stop that nobody asked for by name lets nothing pass.
import { expect } from "@effect/vitest"
import { Deferred, Effect, Layer } from "effect"
import { Bridger, Event, Plugin } from "../src/index.js"
import { closable, fork, id, settle } from "./support.js"
import { it } from "./watched.js"

const May = Event.check<number, string>("test/may"), Named = Event.check<number, string>("test/named", { requiredFrom: ["rule"] })
/** It refuses what is not positive. */
const rule = (name = "rule", ready: Effect.Effect<void, string> = Effect.void): Plugin.Any => Plugin.define({ id: name, requires: [Bridger.Events], listens: [May, Named] }, () => Effect.gen(function* () {
  yield* ready
  const events = yield* Bridger.Events
  yield* events.on(May, (n) => n > 0 ? Effect.void : Effect.fail("no"))
  yield* events.on(Named, () => Effect.void)
}))
/** A host whose close waits for the last plugin, until `go`. `asking` is what the application has kept. */
const closing = Effect.gen(function* () {
  const go = yield* Deferred.make<void>(), { close, host } = yield* closable()
  yield* host.install(Plugin.fromLayer({ id: "slow", requires: [], provides: [] }, () => Layer.effectDiscard(Effect.addFinalizer(() => Deferred.await(go)))))
  const events = yield* host.use(Bridger.Events, Effect.succeed)
  return { host, close, go, asking: (n = 1) => Effect.exit(events.check(May, n)), named: Effect.exit(events.check(Named, 1)) }
})
const missing = (state: string, event = "test/may") => ({ _tag: "Failure", cause: { reasons: [{ error: { _tag: "RuleMissing", event, plugins: [{ ...id("rule"), state }] } }] } })
const passes = { _tag: "Success" }

it.effect("BEH-BR-142: a rule that ran until the host began to close lets nothing pass any more, also once that is over", () => Effect.gen(function* () {
  const { asking, close, go, host, named } = yield* closing
  yield* host.install(rule())
  expect(yield* asking()).toMatchObject(passes)
  const ends = yield* fork(close)
  expect(ends.pollUnsafe()).toBeUndefined()
  expect(yield* asking()).toMatchObject(missing("uninstalled"))
  // The event names it as well, and it is told once.
  expect(yield* named).toMatchObject(missing("uninstalled", "test/named"))
  yield* Deferred.succeed(go, undefined)
  yield* settle
  expect(ends.pollUnsafe()).toBeDefined()
  expect(yield* asking()).toMatchObject(missing("uninstalled"))
}))

it.effect("BEH-BR-142: nor does one that had failed", () => Effect.gen(function* () {
  const { asking, close, go, host } = yield* closing
  yield* Effect.exit(host.install(rule("rule", Effect.fail("broken"))))
  expect(yield* asking()).toMatchObject(missing("failed"))
  yield* fork(close)
  expect(yield* asking()).toMatchObject(missing("uninstalled"))
  yield* Deferred.succeed(go, undefined)
}))

it.effect("BEH-BR-142: a dispatch that waits for a rule as the close begins does not pass either", () => Effect.gen(function* () {
  const { asking, close, go, host } = yield* closing, ready = yield* Deferred.make<void>()
  yield* Effect.forkChild(Effect.exit(host.install(rule("rule", Deferred.await(ready)))))
  yield* settle
  const waits = yield* fork(asking())
  expect(waits.pollUnsafe()).toBeUndefined()
  yield* fork(close)
  expect(waits.pollUnsafe()).toMatchObject({ value: { value: { _tag: "Failure" } } })
  yield* Deferred.succeed(ready, undefined)
  yield* Deferred.succeed(go, undefined)
}))

it.effect("BEH-BR-142: a rule that somebody turned off or removed before the close is not missed in it, and an event without one passes", () => Effect.gen(function* () {
  const { asking, close, go, host, named } = yield* closing
  yield* host.install(rule("off"))
  yield* host.install(rule("gone"))
  yield* host.plugin("off").disable()
  yield* host.plugin("gone").remove()
  expect(yield* asking(-1)).toMatchObject(passes)
  yield* fork(close)
  expect(yield* asking(-1)).toMatchObject(passes)
  // The event itself names this one, and it was never there.
  expect(yield* named).toMatchObject(missing("uninstalled", "test/named"))
  yield* Deferred.succeed(go, undefined)
}))

it.effect("BEH-BR-142: a rule whose removal still waits as the close begins is not missed", () => Effect.gen(function* () {
  const { asking, close, go, host } = yield* closing, done = yield* Deferred.make<void>()
  yield* host.install(Plugin.define({ id: "going", requires: [Bridger.Events], listens: [May] }, () => Effect.gen(function* () {
    yield* (yield* Bridger.Events).on(May, () => Effect.void)
    yield* Effect.addFinalizer(() => Deferred.await(done))
  })))
  yield* fork(host.plugin("going").remove())
  expect(yield* asking()).toMatchObject(passes)
  yield* fork(close)
  expect(yield* asking()).toMatchObject(passes)
  yield* Deferred.succeed(done, undefined)
  yield* Deferred.succeed(go, undefined)
}))

it.effect("BEH-BR-142: a plugin that asks in its own cleanup, as the host closes, is not let pass without the rule", () => Effect.gen(function* () {
  const { close, go, host } = yield* closing
  const seen: Array<unknown> = []
  yield* host.install(rule())
  yield* host.install(Plugin.define({ id: "user", requires: [Bridger.Events] }, () => Effect.gen(function* () {
    const events = yield* Bridger.Events
    yield* Effect.addFinalizer(() => Effect.map(Effect.exit(events.check(May, 1)), (exit) => { seen.push(exit) }))
  })))
  yield* Deferred.succeed(go, undefined)
  yield* close
  expect(seen).toMatchObject([{ _tag: "Failure" }])
}))
