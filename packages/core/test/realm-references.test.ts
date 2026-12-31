// What the handle of a realm takes for a plugin (references/core BEH-BR-147).
import { expect } from "@effect/vitest"
import { Bridger, Plugin } from "../src/index.js"
import { Effect, Exit } from "effect"
import { failureOf, settle, settledIn } from "./support.js"
import { it } from "./watched.js"

it.effect("BEH-BR-147: a handle takes what its realm reports, and no plugin of another realm", () => Effect.gen(function* () {
  const host = yield* Bridger.make(), acme = yield* host.realms.open("acme", { isolate: [] }), a = Plugin.define({ id: "a" }, () => Effect.void)
  const { installed } = yield* acme.reconcile("default", [{ plugin: a }], { onFailure: "report" }), handle = yield* host.install(a)
  expect(yield* settledIn(acme, installed)).toMatchObject([{ id: "a", realm: "acme", state: "active" }])
  yield* acme.requireActive(installed)
  const said = "the handle of realm acme was given plugin a of realm default"
  expect(() => acme.plugin(handle)).toThrow(said)
  expect(String(failureOf(yield* Effect.exit(acme.requireActive([handle]))))).toBe(`Error: ${said}`)
  yield* settle
  expect((yield* host.snapshot).plugins.map((x) => `${x.realm} ${x.state}`).sort()).toEqual(["acme active", "default active"])
  for (const plugin of installed) yield* acme.plugin(plugin).remove()
  // The host still reaches every realm.
  expect(Exit.isSuccess(yield* Effect.exit(settledIn(host, [...installed, handle])))).toBe(true)
}))

it.effect("BEH-BR-024, 147: a handle that is given to the host means its own installation, and never a later one", () => Effect.gen(function* () {
  const host = yield* Bridger.make(), a = Plugin.define({ id: "a" }, () => Effect.void), first = yield* host.install(a)
  yield* host.requireActive([first])
  yield* host.plugin(first).remove()
  const second = yield* host.install(a)
  yield* host.requireActive([second])
  // A copy means the same, as one that was put together from it.
  for (const stale of [first, { ...first }]) for (const call of [host.plugin(stale).remove(), host.plugin(stale).restart(), host.plugin(stale).disable(), host.plugin(stale).inspect]) expect(failureOf(yield* Effect.exit(call))).toMatchObject({ _tag: "UnknownPlugin", id: "a" })
  expect(failureOf(yield* Effect.exit(host.requireActive([first])))).toMatchObject({ _tag: "NotActive", plugins: [{ state: "uninstalled" }] })
  expect(yield* host.plugin(second).inspect).toMatchObject({ state: "active" })
}))
