// What records say of a change to the configuration (BEH-BR-197), as plain data: without a host, a port or a value that leaves.
import { expect, it } from "@effect/vitest"
import { Duration, Effect, Exit, Option, Schema, SubscriptionRef } from "effect"
import { asFound, changesBetween, fieldsOf, isConfiguredAs, makeConfigurations, NextConfig, ownFrom, ownOf, takenBack } from "../src/Configuration.js"
import { ConfigFingerprintUnavailable, ConfigInvalid, type Plugin } from "../src/index.js"
import { become, define, type Registration, type Status } from "../src/Registration.js"
import { A, id, stamp } from "./support.js"
import { drive, PUT, stop, unlocked, world } from "./world.js"

it("BEH-BR-197: a change names the fields that differ, at any depth, and \"\" for a value without fields", () => {
  const before = { port: 1, db: { host: "x", pool: 1 }, hosts: ["a", "b"] }
  expect(changesBetween(before, { ...before })).toEqual([])
  expect(changesBetween(before, { port: 1, db: { host: "x", pool: 9 }, hosts: ["a", "c"], more: true })).toEqual([{ path: "db.pool", value: 9 }, { path: "hosts.1", value: "c" }, { path: "more", value: true }])
  expect(changesBetween(before, { port: 1, hosts: ["a", "b"] })).toEqual([{ path: "db", value: undefined }])
  expect(changesBetween("old", "new")).toEqual([{ path: "", value: "new" }])
})

it("BEH-BR-197: what `install` brings is named by its top fields alone; what is no object has none", () => {
  expect(fieldsOf({ port: "2", db: { pool: 1 } })).toEqual([{ path: "port", value: "2" }, { path: "db", value: { pool: 1 } }])
  for (const raw of ["text", ["x"], null, undefined]) expect(fieldsOf(raw)).toEqual([])
})

it("BEH-BR-197: a dropped change names its own fields, with the fingerprints of the override that stays", () => {
  const stays = { paths: ["a", "b"], fingerprints: [{ path: "a", fingerprint: "old" }, { path: "b", fingerprint: "other" }] }
  expect(takenBack({ paths: ["a"], fingerprints: [{ path: "a", fingerprint: "new" }] }, stays)).toEqual({ paths: ["a"], fingerprints: [{ path: "a", fingerprint: "old" }] })
  expect(takenBack({ paths: ["c"] }, stays)).toEqual({ paths: ["c"] })
  expect(takenBack({ paths: ["c"] }, undefined)).toEqual({ paths: ["c"] })
  expect(takenBack(undefined, stays)).toBeUndefined()
})

/** `a` runs with `{ n: 1 }` from the source, and can take `n` over while it does; a fingerprint is made of every field. */
const running = Effect.gen(function* () {
  const a = world().add("a", A), field = Schema.optionalKey(Schema.Number)
  define(unlocked, a, { ...a.def, config: Schema.Struct({ n: Schema.Number, m: field }), volatile: ["n"] })
  if (a.status.state === "active") yield* SubscriptionRef.set(a.status.built.config, { n: 1 })
  const of = makeConfigurations({ source: () => Effect.succeed({ n: 1 }), buildTimeout: Duration.seconds(1), fingerprintTimeout: Duration.seconds(1), fingerprinter: { forChange: () => Effect.succeed(() => (value) => Effect.succeed(stamp(value))) } })
  return { a, of }
})
const valueOf = ({ status }: Registration) => status.state === "active" ? SubscriptionRef.getUnsafe(status.built.config) : undefined

it.effect("BEH-BR-102, 188, 218: what a reconfigure brings is read, told and approved first, and applied only when it is decided", () => Effect.gen(function* () {
  const { a, of } = yield* running, asked = { operation: "reconfigure", config: ownFrom(NextConfig.value({ n: 2 })) } as const, before = { override: undefined, value: valueOf(a) }
  const found = yield* of.prepare(a, asked), change = { paths: ["n"], fingerprints: [{ path: "n", fingerprint: stamp(2) }] }, request = asFound(asked, found)
  expect(found.configChange).toEqual(change)
  expect({ override: a.override, value: valueOf(a) }).toEqual(before)
  const settled = of.settle(a, request, found.read, false)
  expect(settled).toMatchObject({ kind: "in place", isNoop: false, paths: ["n"] })
  expect(found.against && isConfiguredAs(a, found.against)).toBe(true)
  if (settled.kind === "in place") yield* settled.apply
  expect([a.override, valueOf(a)]).toEqual([{ raw: { n: 2 }, change, fields: ["n"] }, { n: 2 }])
  expect(found.against && isConfiguredAs(a, found.against)).toBe(false)
  // A field that no run takes over goes with the restart, and one that does not fit goes nowhere.
  const other = { operation: "reconfigure", config: ownFrom(NextConfig.value({ n: 2, m: 3 })) } as const
  expect(of.settle(a, other, (yield* of.prepare(a, other)).read, false)).toEqual({ kind: "goes with the operation" })
  expect(yield* Effect.flip(of.prepare(a, { operation: "reconfigure", config: ownFrom(NextConfig.value({})) }))).toBeInstanceOf(ConfigInvalid)
}))

it.effect("BEH-BR-188: a configuration is read again for another definition, unless its fingerprints were made for the first", () => Effect.gen(function* () {
  const { a, of } = yield* running, plain = { operation: "reconfigure", config: ownFrom(NextConfig.value({ n: 2 })) } as const
  const found = yield* of.prepare(a, plain)
  define(unlocked, a, { ...a.def })
  expect(of.settle(a, asFound(plain, found), found.read, false)).toMatchObject({ kind: "refused", error: new ConfigFingerprintUnavailable({ operation: "reconfigure", message: "configuration fingerprints unavailable: definition changed" }) })
  const settled = of.settle(a, plain, undefined, false)
  expect(settled.kind === "unread" && of.settle(a, plain, yield* settled.read, false).kind).toBe("in place")
}))

it.effect("BEH-BR-101, 102: when it is decided a configuration is kept, taken over, or left to the operation, and nothing changes before that", () => Effect.gen(function* () {
  const { a, of } = yield* running
  const settled = (config: ReturnType<typeof ownOf>, onlyStores = false) => Effect.gen(function* () {
    const request = { operation: "reconfigure", config } as const
    return of.settle(a, request, (yield* of.prepare(a, request)).read, onlyStores)
  })
  // The run has this value from the source: only where it comes from changes.
  const stored = yield* settled(ownOf({ n: 1 }))
  expect([stored, a.override]).toEqual([expect.objectContaining({ kind: "in place", isNoop: false }), undefined])
  if (stored.kind === "in place") yield* stored.apply
  expect(yield* settled(ownOf({ n: 1 }))).toMatchObject({ kind: "in place", isNoop: true })
  expect(yield* settled(ownOf({ n: 1, m: 2 }))).toEqual({ kind: "goes with the operation" })
  expect(yield* settled(ownOf({ n: 1, m: 2 }), true)).toMatchObject({ kind: "in place", isNoop: false })
  // One that brings none has nothing to read; a `replace` has what the source holds read, of which the records say only where it comes from.
  expect([yield* of.prepare(a, { operation: "restart" }), of.settle(a, { operation: "restart" }, undefined, false)]).toEqual([{}, { kind: "goes with the operation" }])
  const request = { operation: "replace", def: a.def, config: ownOf(undefined) } as const, found = yield* of.prepare(a, request)
  expect(found).toEqual({ configFrom: { before: "caller", after: "source" }, against: { override: a.override, value: Option.some({ n: 1 }) }, read: { def: a.def, result: Exit.succeed({ n: 1 }) } })
  expect([of.settle(a, request, undefined, false).kind, of.settle(a, request, found.read, false).kind]).toEqual(["unread", "goes with the operation"])
}))

it.effect("BEH-BR-050, 054: a replace has the source read only for a plugin with a run to lose", () => Effect.gen(function* () {
  const w = world(), of = makeConfigurations({ source: () => Effect.fail("gone"), buildTimeout: Duration.seconds(1), fingerprintTimeout: Duration.seconds(1), fingerprinter: undefined })
  const next = { ...w.add("next", A).def, config: Schema.Struct({ n: Schema.Number }) }
  const isRefused = (r: Registration, def: Plugin.Installable = next) => Effect.map(Effect.exit(of.prepare(r, { operation: "replace", def, config: ownOf(undefined) })), Exit.isFailure)
  const refused: Array<string> = []
  for (const [name, put] of Object.entries<(r: Registration) => Status>(PUT)) {
    const r = w.add(name, A)
    become(unlocked, r, put(r))
    if (yield* isRefused(r)) refused.push(name)
  }
  // Those that `PUT` has stopping do so for the host: their run goes whatever the call does. One that stops for an operation may still be left as it was.
  expect(refused).toEqual(["building", "clearing", "active"])
  const parked = w.add("a", A)
  stop(parked, drive(), { phase: "parked" })
  expect([yield* isRefused(parked), yield* isRefused(w.add("b", A), w.add("plain", A).def)]).toEqual([true, false])
}))

it.effect("an `undefined` that is given is a value of its own; one that is left out leaves the source", () => Effect.gen(function* () {
  const { a, of } = yield* running
  expect([ownOf(undefined), ownFrom(NextConfig.source), ownFrom(NextConfig.value(undefined))]).toEqual([{ override: undefined }, { override: undefined }, { override: { raw: undefined } }])
  expect(yield* of.ofInstall(id("a"), ownOf(undefined))).toEqual({})
  expect((yield* Effect.flip(of.prepare(a, { operation: "reconfigure", config: ownFrom(NextConfig.value(undefined)) })))._tag).toBe("ConfigInvalid")
}))
