// What the handle of a realm takes for a plugin (references/core BEH-BR-147).
import { expect } from "@effect/vitest"
import { Bridger, Plugin } from "../src/index.js"
import { Effect, Exit } from "effect"
import { failureOf, settle, settledIn } from "./support.js"
import { it } from "./watched.js"

it.effect("BEH-BR-147: a handle takes what its realm reports, and no plugin of another realm", () => Effect.gen(function* () {
  const host = yield* Bridger.make(), acme = yield* host.defineRealm("acme", { isolate: [] }), a = Plugin.define({ id: "a" }, () => Effect.void)
  const { installed } = yield* acme.reconcile([{ plugin: a }]), handle = yield* host.install(a)
  expect(yield* settledIn(acme, installed)).toMatchObject([{ id: "a", realm: "acme", state: "active" }])
  yield* acme.requireActive(installed)
  const calls: ReadonlyArray<Effect.Effect<unknown, unknown>> = [
    acme.remove(handle), acme.restart(handle), acme.disable(handle), acme.enable(handle), acme.retry(handle), acme.retryCleanup(handle), acme.abort(handle),
    acme.inspect(handle), settledIn(acme, [handle]), acme.requireActive([handle])
  ]
  for (const call of calls) expect(String(failureOf(yield* Effect.exit(call)))).toBe("Error: the handle of realm acme was given plugin a of realm default")
  yield* settle
  expect((yield* host.snapshot).plugins.map((x) => `${x.realm} ${x.state}`).sort()).toEqual(["acme active", "default active"])
  for (const plugin of installed) yield* acme.remove(plugin)
  // The host still reaches every realm.
  expect(Exit.isSuccess(yield* Effect.exit(settledIn(host, [...installed, handle])))).toBe(true)
}))

it.effect("BEH-BR-024, 147: a handle that is given to the host means its own installation, and never a later one", () => Effect.gen(function* () {
  const host = yield* Bridger.make(), a = Plugin.define({ id: "a" }, () => Effect.void), first = yield* host.install(a)
  yield* host.requireActive([first])
  yield* host.remove(first)
  const second = yield* host.install(a)
  yield* host.requireActive([second])
  // A copy means the same, as one that was put together from it.
  for (const stale of [first, { ...first }]) for (const call of [host.remove(stale), host.restart(stale), host.disable(stale), host.inspect(stale)]) expect(failureOf(yield* Effect.exit(call))).toMatchObject({ _tag: "UnknownPlugin", id: "a" })
  expect(failureOf(yield* Effect.exit(host.requireActive([first])))).toMatchObject({ _tag: "NotActive", plugins: [{ state: "uninstalled" }] })
  expect(yield* host.inspect(second)).toMatchObject({ state: "active" })
}))
