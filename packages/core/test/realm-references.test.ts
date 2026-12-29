// What the handle of a realm takes for a plugin (references/core BEH-BR-147).
import { expect } from "@effect/vitest"
import { Bridger, Plugin } from "../src/index.js"
import { Effect, Exit } from "effect"
import { failureOf, settle } from "./support.js"
import { it } from "./watched.js"

it.effect("BEH-BR-147: a handle takes what its realm reports, and no plugin of another realm", () => Effect.gen(function* () {
  const host = yield* Bridger.make(), acme = yield* host.defineRealm("acme", { isolate: [] }), a = Plugin.define({ id: "a" }, () => Effect.void)
  const { installed } = yield* acme.reconcile([{ plugin: a }]), handle = yield* host.install(a)
  expect(yield* acme.awaitSettled(installed)).toMatchObject([{ id: "a", realm: "acme", state: "active" }])
  yield* acme.requireActive(installed)
  const calls: ReadonlyArray<Effect.Effect<unknown, unknown>> = [
    acme.remove(handle.plugin), acme.restart(handle.plugin), acme.disable(handle.plugin), acme.enable(handle.plugin), acme.retry(handle.plugin), acme.retryCleanup(handle.plugin), acme.abort(handle.plugin),
    acme.inspect(handle.plugin), acme.awaitSettled([handle.plugin]), acme.requireActive([handle.plugin])
  ]
  for (const call of calls) expect(String(failureOf(yield* Effect.exit(call)))).toBe("Error: the handle of realm acme was given plugin a of realm default")
  yield* settle
  expect((yield* host.snapshot).plugins.map((x) => [x.realm, x.state]).sort()).toEqual([["acme", "active"], ["default", "active"]])
  for (const plugin of installed) yield* acme.remove(plugin)
  // The host still reaches every realm.
  expect(Exit.isSuccess(yield* Effect.exit(host.awaitSettled([...installed, handle.plugin])))).toBe(true)
}))
