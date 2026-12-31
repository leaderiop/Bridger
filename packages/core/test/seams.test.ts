// Where two parts of the host meet that were each written without the other: who wakes, what a key is checked against, and what a list or a kill finds.
import { expect } from "@effect/vitest"
import { Context, Deferred, Effect, Fiber, Layer, Schema } from "effect"
import { Bridger, Event, MandatoryInterception, type Manifest, Plugin } from "../src/index.js"
import { A, audit, B, closable, containing, entry, errorOf, fork, holding, id, installed, pass, service, states, settledIn } from "./support.js"
import { it } from "./watched.js"

/** `def` by its manifest alone. */
const lazy = (def: Plugin.Any, fields: Partial<Manifest.PluginManifest> = {}) => {
  const ids = (keys: Plugin.Keys) => keys.map(({ key }) => ({ serviceId: key }))
  return Plugin.lazy({ manifest: { manifestVersion: 1, id: def.id, version: "1.0.0", provides: ids(def.provides), requires: ids(def.requires), ...fields }, load: Effect.succeed({ ...def, meta: { version: "1.0.0" } }) })
}

it.effect("BEH-BR-005, 260: what is mandatory for a service is found by its id, and has to be written against its key", () => Effect.gen(function* () {
  class Copy extends Context.Service<Copy, string>()("test/A") {}
  const { host } = yield* closable({ mandatoryInterceptions: [MandatoryInterception.replace(Copy, (inner) => `seal(${inner})`, { id: "seal" })] })
  yield* host.install(service("a", A, []))
  yield* host.install(service("b", B, [A]), { onFailure: "report" })
  yield* host.awaitIdle()
  expect(yield* entry(host, "b")).toMatchObject({ state: "failed", failure: { code: "KeyMismatch", message: containing("test/A") } })
  // It binds the application as well.
  expect(yield* errorOf(host.use(A, Effect.succeed))).toMatchObject({ _tag: "KeyMismatch", serviceId: "test/A" })
}))

it.effect("BEH-BR-140, 249: an event of one realm wakes the dormant plugins that would hear it, and no others", () => Effect.gen(function* () {
  const Posted = Event.emit<{ readonly tenant: string }>("seams/posted", { realm: ({ tenant }) => tenant }), heard: Array<string> = []
  const ear = (where: string) => lazy(Plugin.fromLayer({ id: "ear", requires: [Bridger.Events], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
    yield* (yield* Bridger.Events).on(Posted, ({ tenant }) => Effect.sync(() => { heard.push(`${where} hears ${tenant}`) }))
  }))), { activation: [{ _tag: "OnEvent", eventId: "seams/posted" }] })
  const { host } = yield* installed([])
  for (const tenant of ["acme", "globex"]) yield* (yield* host.realms.open(tenant, { isolate: [] })).install(ear(tenant))
  yield* host.install(ear("default"))
  yield* host.use(Bridger.Events, (events) => events.emit(Posted, { tenant: "acme" }))
  yield* host.awaitIdle({ everyRealm: true })
  yield* pass("1 second")
  expect((yield* host.snapshot).plugins.map(({ realm, state }) => `${realm} ${state}`).sort()).toEqual(["acme active", "default active", "globex dormant"])
  expect(heard.sort()).toEqual(["acme hears acme", "default hears acme"])
}))

it.effect("BEH-BR-040, 244: a dormant plugin has settled; one that needs it has not until it is up", () => Effect.gen(function* () {
  const { host } = yield* installed([]), until = yield* Deferred.make<void>(), { build, ...a } = service("a", A, [])
  yield* host.install(lazy({ ...a, build: Layer.merge(build, Layer.effectDiscard(Deferred.await(until))) }))
  expect(yield* settledIn(host, ["a"])).toMatchObject([{ state: "dormant" }])
  yield* host.install(service("b", B, [A]), { onFailure: "report" })
  const waiting = yield* fork(settledIn(host, ["a", "b"]))
  expect(waiting.pollUnsafe()).toBeUndefined()
  yield* Deferred.succeed(until, undefined)
  expect(yield* yield* Fiber.join(waiting)).toMatchObject([{ state: "active" }, { state: "active" }])
}))

it.effect("BEH-BR-190, 246: a lazy plugin takes the next configuration like any other, and the trail says when its origin is not known yet", () => Effect.gen(function* () {
  const { records, wired } = audit(), { host } = yield* installed([]).pipe(wired)
  const sized = Plugin.fromLayer({ id: "a", requires: [], provides: [A], config: Schema.Struct({ size: Schema.Number }) }, () => Layer.effect(A, Effect.map(Plugin.Config<{ readonly size: number }>(), ({ config: value }) => `a${value.size}`)))
  yield* host.install(sized, { config: { size: 1 } })
  yield* host.awaitIdle()
  const moved = (operation: string) => records.filter((r) => r.operation === operation && r.phase === "requested").map((r) => r.configFrom)
  yield* host.plugin("a").replace(lazy(sized), { configFrom: "source" })
  expect(moved("replace")).toEqual([{ before: "caller", after: "unknown" }])
  yield* host.plugin("a").replace(lazy(sized, { config: { schema: {} } }), { config: { size: 2 } })
  expect(moved("replace").at(-1)).toEqual({ before: "unknown", after: "caller" })
  expect(yield* entry(host, "a")).toMatchObject({ state: "dormant" })
  yield* host.wake({ _tag: "OnService", serviceId: "test/A" })
  yield* host.awaitIdle()
  expect(yield* host.use(A, Effect.succeed)).toBe("a2")
}))

it.effect("BEH-BR-074, 155: what a parked disable keeps closed, a later list that leaves it out removes", () => Effect.gen(function* () {
  const { host } = yield* closable(), until = yield* Deferred.make<void>(), b = { plugin: service("b", B, []) }
  yield* host.reconcile("default", [{ plugin: service("a", A, []) }, b], { onFailure: "report" })
  yield* host.awaitIdle()
  yield* holding(host, A, until)
  const killing = yield* fork(errorOf(host.plugin("a").disable({ drain: "1 second", onDrainTimeout: "park" })))
  yield* pass("1 second")
  expect(yield* yield* Fiber.join(killing)).toMatchObject({ _tag: "DrainTimeout", ...id("a") })
  expect(yield* errorOf(host.use(A, Effect.succeed))).toMatchObject({ _tag: "ServiceUnavailable" })
  yield* Deferred.succeed(until, undefined)
  yield* pass("1 second")
  // It stays closed until somebody goes on with it.
  expect(yield* entry(host, "a")).toMatchObject({ state: "stopping", parked: true })
  yield* host.plugin("a").disable({ onDrainTimeout: "park" })
  expect(yield* host.reconcile("default", [b], { onFailure: "report" })).toMatchObject({ removed: [id("a")], rejected: [] })
  expect(states(yield* host.snapshot)).toEqual({ b: "active" })
}))
