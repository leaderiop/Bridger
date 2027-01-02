// Random histories against the model of the specification (references/core/formal/model.ts), and random values through JSON.
import { expect, it } from "@effect/vitest"
import { type Context, Arbitrary, Effect, Exit, Fiber, Layer, Schema } from "effect"
import { quiescent, type Desired } from "../../../references/core/formal/model.js"
import { HostEvent, HostSnapshot, Plugin } from "../src/index.js"
import { A, B, C, D, closable, settle, the } from "./support.js"

/** One that takes a while to build and to hand its state on, so that the next call finds it under way. */
const slow = <I>(id: string, key: Context.Key<I, string>, requires: Plugin.Keys): Plugin.Any => Plugin.fromLayer({
  id, requires, provides: [key], handoff: Plugin.handoff({ version: "1", schema: Schema.String, export: Effect.as(settle, id), import: () => settle })
}, () => Layer.effect(key, Effect.as(settle, id)))
/** The same by its manifest, with code that comes and goes. */
const lazily = (def: Plugin.Any): Plugin.Installable => {
  const ids = (keys: Plugin.Keys) => keys.map(({ key }) => ({ serviceId: key }))
  return Plugin.lazy({ manifest: { manifestVersion: 1, id: def.id, version: "1.0.0", provides: ids(def.provides), requires: ids(def.requires) }, load: Effect.as(settle, { ...def, meta: { version: "1.0.0" } }) })
}
const defs = { a: slow("a", A, []), b: slow("b", B, [A]), c: slow("c", C, [A]), d: slow("d", D, [B, C]) }
const Realm = Schema.Literals(["default", "tenant"])
const Step = Schema.Struct({ op: Schema.Literals(["install", "remove", "disable", "enable", "restart", "replace", "wake"]), at: Schema.Literals(["a", "b", "c", "d"]), realm: Realm, wait: Schema.Boolean })
/** The tenant has an A and a C of its own; the B and D of whoever comes first serve both realms. */
const isolate = [A, C]
/** Each plugin is there from the start, in one of the realms: of histories without that, few would have a service that crosses them. */
const Start = Arbitrary.schema(Schema.Struct({ a: Realm, b: Realm, c: Realm, d: Realm }))
const Lazies = Arbitrary.schema(Schema.Struct({ a: Schema.Boolean, b: Schema.Boolean, c: Schema.Boolean, d: Schema.Boolean }))
const History = Arbitrary.array(Arbitrary.schema(Step), { maxLength: 24 })

/** A host that never comes to rest is a finding with a history, not a test that runs out of time. */
const rests = (idle: Effect.Effect<void, unknown>) => Effect.gen(function* () {
  const waiting = yield* Effect.forkChild(idle)
  for (let i = 0; i < 20 && waiting.pollUnsafe() === undefined; i++) yield* settle
  if (waiting.pollUnsafe() === undefined) return yield* Effect.andThen(Fiber.interrupt(waiting), Effect.die(new Error("the host does not come to rest")))
})

const shown = (plugins: ReadonlyArray<{ readonly id: string; readonly realm: string; readonly state: string }>) => Object.fromEntries(plugins.map(({ id, realm, state }) => [`${id}@${realm}`, state]))

it.effect.prop("BEH-BR-160: whatever was done to it, a host rests in the states that the model gives, but that a lazy plugin which nothing needs may still be dormant", [Start, Lazies, History], ([start, lazies, steps]) => Effect.gen(function* () {
  const { close, host } = yield* closable({ limits: { concurrency: 1 } }), enabled = new Map<string, { readonly at: keyof typeof defs; readonly realm: string; readonly on: boolean }>()
  yield* host.realms.open("tenant", { isolate, provideNonIsolated: "allow" })
  for (const { at, op, realm, wait } of [...(["a", "b", "c", "d"] as const).map((at) => ({ at, op: "install", realm: start[at], wait: false } as const)), ...steps]) {
    const name = `${at}@${realm}`
    const exit = yield* Effect.exit<unknown, unknown, never>(op === "install" ? (yield* host.realms.get(realm)).install(lazies[at] ? lazily(defs[at]) : defs[at])
      : op === "wake" ? (yield* host.realms.get(realm)).wake({ _tag: "OnService", serviceId: the(defs[at].provides[0]).key }) : op === "replace" ? host.plugin({ id: at, realm }).replace(defs[at], { configFrom: "source", onFailure: "report" }) : op === "restart" || op === "enable" ? host.plugin({ id: at, realm })[op]({ onFailure: "report" }) : host.plugin({ id: at, realm })[op]())
    if (Exit.isSuccess(exit)) switch (op) {
      case "install": case "enable": enabled.set(name, { at, realm, on: true }); break
      case "disable": enabled.set(name, { at, realm, on: false }); break
      case "remove": enabled.delete(name); break
      case "restart": case "replace": case "wake": break
    }
    if (wait) yield* rests(host.awaitIdle({ everyRealm: true }))
  }
  yield* rests(host.awaitIdle({ everyRealm: true }))
  const desired: Desired = Array.from(enabled.values(), ({ at: id, on, realm }) => ({ enabled: on, reg: { id, realm, requires: defs[id].requires.map(({ key }) => key), provides: defs[id].provides.map(({ key }) => key) } }))
  const expected = shown(quiescent(desired, { tenant: new Set(isolate.map(({ key }) => key)) })), { plugins } = yield* host.snapshot
  // Whether it was woken is history. It would wait or run, and nobody who requires it can tell: that would have woken it.
  expect(shown(plugins.map((x) => x.state === "dormant" && expected[`${x.id}@${x.realm}`] !== "disabled" ? { ...x, state: String(expected[`${x.id}@${x.realm}`]) } : x))).toEqual(expected)
  for (const x of plugins) if (x.state === "dormant") expect(lazies[defs.a.id === x.id ? "a" : defs.b.id === x.id ? "b" : defs.c.id === x.id ? "c" : "d"]).toBe(true)
  yield* close
}), { timeout: 30_000, arbitrary: { runs: 150, size: 24 } })

const Wanted = Schema.Struct({ at: Schema.Literals(["a", "b", "c", "d"]), realm: Realm, disabled: Schema.Boolean, version: Schema.Literals(["1", "2"]) })
const Lists = Arbitrary.array(Arbitrary.array(Arbitrary.schema(Wanted), { maxLength: 4 }), { maxLength: 6 })

it.effect.prop("BEH-BR-159: whatever lists came before, a host ends as the last one says, and that one again changes nothing", [Lists, Arbitrary.schema(Schema.Boolean)], ([lists, wait]) => Effect.gen(function* () {
  const { close, host } = yield* closable({ limits: { concurrency: 1 } })
  yield* host.realms.open("tenant", { isolate, provideNonIsolated: "allow" })
  // One entry for each plugin: which of two providers of one service would win depends on who came first.
  const entries = lists.map((list) => [...new Map(list.map((x) => [x.at, x])).values()].map(({ at, disabled, realm, version }) => ({ id: at, realm, disabled, version })))
  // The generated name stays beside the entry: that of a plugin is any string.
  const listed = (list: (typeof entries)[number]) => Effect.forEach(["default", "tenant"], (realm) => Effect.flatMap(host.realms.get(realm), ({ reconcile }) =>
    reconcile("default", list.filter((x) => x.realm === realm).map(({ disabled, id, version }) => ({ disabled, plugin: { ...defs[id], meta: { version, digest: version } } })), { onFailure: "report" })))
  for (const list of entries) {
    // A provider for both realms can move to the one whose list comes first: there is room for it only once the other has let it go.
    yield* listed(list)
    expect((yield* listed(list)).flatMap(({ rejected }) => rejected)).toEqual([])
    if (wait) yield* rests(host.awaitIdle({ everyRealm: true }))
  }
  yield* rests(host.awaitIdle({ everyRealm: true }))
  const last = entries.at(-1) ?? [], before = yield* host.snapshot
  expect((yield* listed(last)).flatMap(({ unchanged }) => unchanged)).toEqual(["default", "tenant"].flatMap((realm) => last.flatMap((x) => x.realm === realm ? [{ id: x.id, realm }] : [])))
  expect((yield* host.snapshot).revision).toBe(before.revision)
  const desired: Desired = last.map(({ disabled, id, realm }) => ({ enabled: !disabled, reg: { id, realm, requires: defs[id].requires.map(({ key }) => key), provides: defs[id].provides.map(({ key }) => key) } }))
  expect(shown(before.plugins)).toEqual(shown(quiescent(desired, { tenant: new Set(isolate.map(({ key }) => key)) })))
  yield* close
}), { timeout: 30_000, arbitrary: { runs: 100, size: 24 } })

it.effect.prop("BEH-BR-029: a snapshot and an event come back from JSON as they were", [HostSnapshot, HostEvent], ([snapshot, event]) => Effect.gen(function* () {
  const through = <X>(schema: Schema.Codec<X, unknown>, value: X) => Effect.gen(function* () {
    const json = Schema.toCodecJson(schema)
    expect(yield* Schema.decodeUnknownEffect(json)(JSON.parse(JSON.stringify(yield* Schema.encodeEffect(json)(value))))).toEqual(value)
  })
  yield* through(HostSnapshot, snapshot)
  yield* through(HostEvent, event)
}), { arbitrary: { runs: 100 } })
