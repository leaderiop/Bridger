// What a manifest may say, when a definition is what it says, and what a new one asks for besides (references/core BEH-BR-241 to 243). No host.
import { describe, expect, it } from "@effect/vitest"
import { Context, Effect, Layer, Schema } from "effect"
import { Bridger, Contract, Manifest, Plugin } from "../src/index.js"
import { satisfies } from "../src/Contract.js"
import { problemOf, untyped } from "./support.js"

interface StoreShape { readonly get: (id: string) => Effect.Effect<string>; readonly put: (id: string) => Effect.Effect<void> }
class Store extends Context.Service<Store, StoreShape>()("acme/Store@2") {}
class Plain extends Context.Service<Plain, string>()("acme/Plain") {}
class Second extends Context.Service<Second, string>()("acme/Second") {}
class Other extends Context.Service<Other, string>()("acme/Other") {}
const text = { payload: Schema.String, success: Schema.String }
const StoreAt = Contract.make(Store, { version: "2.1.0", methods: { get: text, put: { payload: Schema.String, success: Schema.Void } } })

const schemas = { version: "2.1.0", methods: StoreAt.descriptor.schemas }
const code: Plugin.Any = { ...Plugin.fromLayer({ id: "shop", requires: [], provides: [] }, () => Layer.empty), requires: [StoreAt.range("^2.0")], provides: [Plain, Second], optional: [Other], meta: { version: "1.2.3", digest: "sha-1" } }
const sound: Manifest.PluginManifest = {
  manifestVersion: 1, id: "shop", version: "1.2.3", provides: [{ serviceId: "acme/Second" }, { serviceId: "acme/Plain" }], requires: [{ serviceId: "acme/Store@2", version: "2.1.0", range: "^2.0", methods: ["put", "get"] }], optional: [{ serviceId: "acme/Other" }]
}
const lazy = (change: object, more: object = {}) => Plugin.lazy({ manifest: untyped<Manifest.PluginManifest>({ ...sound, ...change }), load: Effect.never, ...more })
const VERSION = Bridger.version

describe("BEH-BR-241: a manifest that is no manifest", () => {
  const store = { serviceId: "acme/Store@2", version: "2.1.0", range: "^2.0", methods: ["get"] }, { range: _, ...unranged } = store, { version: __, ...unversioned } = store, { methods: ___, ...unlisted } = store
  const cases: ReadonlyArray<readonly [string, object, string | undefined]> = [
    ["as it should be", {}, undefined],
    ["with fields of a later version", { colour: "red" }, undefined],
    ["of another shape", { manifestVersion: 2 }, "manifest: manifestVersion is missing, or not what it should be"],
    ["without a version", { version: undefined }, "manifest: version is missing, or not what it should be"],
    ["with a number for a service", { provides: [{ serviceId: "a" }, { serviceId: 12345 }] }, "manifest: provides[1].serviceId is missing, or not what it should be"],
    ["with a trigger that nobody knows", { activation: [{ _tag: "OnTuesday" }] }, "manifest: activation[0]"],
    ["with a role that nobody knows", { contributions: [{ registry: "r", id: "x", role: "boss" }] }, "manifest: contributions[0].role is missing, or not what it should be"],
    ["a version without methods", { requires: [unlisted] }, "manifest: requires[0].methods: missing beside a version"],
    ["a required version without a range", { requires: [unranged] }, "manifest: requires[0].range: missing beside a version"],
    ["an optional version without a range", { optional: [unranged] }, "manifest: optional[0].range: missing beside a version"],
    ["a provided version without a range", { provides: [unranged], requires: [] }, undefined],
    ["schemas without a version", { requires: [{ serviceId: "a", schemas }] }, "manifest: requires[0].schemas: without a version"],
    ["methods without a version", { requires: [unversioned] }, "manifest: requires[0].methods: without a version"],
    ["a range without a version", { requires: [{ serviceId: "a", range: "^1" }] }, "manifest: requires[0].range: without a version"],
    ["an internal service with a version", { requires: [{ ...store, internal: true }] }, "manifest: requires[0].internal: with a version"],
    ["an internal service", { requires: [{ serviceId: "a", internal: true }] }, undefined],
    ["a service in two places", { provides: [{ serviceId: "acme/Store@2" }] }, "acme/Store@2 is in both requires and provides"],
    ["a range that is none", { requires: [{ ...store, range: "latest" }] }, "\"latest\" is not a range"],
    ["an empty id", { id: "" }, "id is empty"],
    ["an engine range that is none", { engines: { "@bridger/core": "newest" } }, 'manifest: engines["@bridger/core"] is not a range'],
    ["an engine that is not this one", { engines: { node: "^99" } }, undefined],
    ["an engine range that fits", { engines: { "@bridger/core": VERSION } }, undefined],
    ["an engine range that does not", { engines: { "@bridger/core": "^99" } }, "needs @bridger/core ^99"]
  ]
  for (const [what, change, expected] of cases) it(what, () => {
    const problem = problemOf(lazy(change))
    if (expected === undefined) expect(problem).toBeUndefined()
    else expect(problem).toContain(expected)
    expect(String(problem)).not.toContain("12345")
  })
  it("nothing at all", () => { expect(problemOf(Object.assign({}, code, { manifest: untyped<Manifest.PluginManifest>(null) }))).toBe("manifest: it is missing, or not what it should be") })
  it("beside options that make no sense", () => {
    expect(problemOf(lazy({ digest: "sha-1" }, { digest: "sha-2" }))).toBe("manifest: digest is not the one given beside it")
    expect(problemOf(lazy({ digest: "sha-1" }, { digest: "sha-1" }))).toBeUndefined()
    expect(problemOf(lazy({}, { idle: 0 }))).toBe("idle is not a positive finite duration")
    expect(problemOf(lazy({}, { holdTimeout: "Infinity" }))).toBe("holdTimeout is not a positive finite duration")
  })
  it("the version of the package is one", () => { expect(satisfies(VERSION, VERSION)).toBe(true) })
})

describe("BEH-BR-242: a definition with a manifest", () => {
  const cases: ReadonlyArray<readonly [string, object, string | undefined]> = [
    ["that says the same, in any order", {}, undefined],
    ["that knows its digest", { digest: "sha-1" }, undefined],
    ["of another plugin", { id: "shop2" }, "id"],
    ["of another version", { version: "1.2.4" }, "version"],
    ["of another build", { digest: "sha-2" }, "digest"],
    ["with another service", { provides: [{ serviceId: "acme/Plane" }] }, "provides"],
    ["with one less", { optional: [] }, "optional"],
    ["with a plain key for a contract", { requires: [{ serviceId: "acme/Store@2" }] }, "requires"],
    ["with another range", { requires: [{ ...sound.requires[0], range: "^2.1" }] }, "requires"],
    ["with another version of the contract", { requires: [{ ...sound.requires[0], version: "2.2.0" }] }, "requires"],
    ["with another method", { requires: [{ ...sound.requires[0], methods: ["get"] }] }, "requires"]
  ]
  for (const [what, change, field] of cases) it(what, () => {
    expect(problemOf({ ...code, manifest: { ...sound, ...change } })).toBe(field && `manifest: ${field} is not that of the definition`)
  })
})

describe("BEH-BR-243: what a new version asks for", () => {
  const ask = (requested: NonNullable<Manifest.PluginManifest["requested"]>, more: object = {}): Manifest.PluginManifest => ({ ...sound, requested, ...more })
  const diff = (a: Manifest.PluginManifest | undefined, b: Manifest.PluginManifest) => {
    const { requiresConsent, ...lists } = Manifest.consentDiff(a, b)
    return { ...Object.fromEntries(Object.entries(lists).flatMap(([name, list]) => list.length > 0 ? [[name, list]] : [])), requiresConsent }
  }
  it("nothing new", () => {
    expect(diff(ask({ permissions: ["a", "b"] }), ask({ permissions: ["b", "a", "a"] }, { version: "9.9.9", digest: "x", description: "y" }))).toEqual({ requiresConsent: false })
  })
  it("more, less, and both", () => {
    expect(diff(ask({ permissions: ["a", "b"] }), ask({ permissions: ["c", "B", "a"] }))).toEqual({
      widened: [{ path: "requested.permissions", added: ["B", "c"] }], narrowed: [{ path: "requested.permissions", removed: ["b"] }], requiresConsent: true
    })
    expect(diff(ask({ egress: [{ host: "x" }] }, { mounts: ["kid"] }), ask({}))).toEqual({ narrowed: [{ path: "mounts", removed: ["kid"] }, { path: "requested.egress", removed: ["x"] }], requiresConsent: false })
  })
  it("a capability by its methods, of which none listed means all", () => {
    const of = (methods?: ReadonlyArray<string>) => ask({ capabilities: [{ serviceId: "db", ...(methods && { methods }) }] }), path = "requested.capabilities[db].methods"
    expect(diff(of(["get"]), of(["get", "put"]))).toEqual({ widened: [{ path, added: ["put"] }], requiresConsent: true })
    expect(diff(of(["get"]), of())).toEqual({ widened: [{ path, from: "list", to: "all" }], requiresConsent: true })
    expect(diff(of(), of(["get"]))).toEqual({ narrowed: [{ path, from: "all", to: "list" }], requiresConsent: false })
    expect(diff(of(), of())).toEqual({ requiresConsent: false })
    expect(diff(ask({}), of(["get"]))).toEqual({ widened: [{ path: "requested.capabilities", added: ["db"] }], requiresConsent: true })
  })
  it("another purpose, another label, and what nobody here knows", () => {
    const of = (purpose: string, more: object) => ask({ egress: [{ host: "x", purpose }] }, more)
    expect(diff(of("mail", { publisher: "acme", hint: { a: 1 } }), of("ads", { publisher: "evil", tier: "gold", hint: { a: 2 } }))).toEqual({
      relabelled: [{ path: "publisher", from: "acme", to: "evil" }, { path: "tier", to: "gold" }],
      unclassified: [{ path: "hint" }, { path: "requested.egress[x].purpose", from: "mail", to: "ads" }], requiresConsent: true
    })
    // Written anew, but the same.
    expect(diff(of("mail", { hint: { a: 1 } }), of("mail", { hint: { a: 1 } }))).toEqual({ requiresConsent: false })
    expect(diff(ask({}), ask(untyped({ gpu: true })))).toEqual({ unclassified: [{ path: "requested.gpu" }], requiresConsent: true })
    expect(diff(sound, { ...sound, provides: [] })).toEqual({ unclassified: [{ path: "provides" }], requiresConsent: true })
  })
  it("a first version: all that it asks for", () => {
    expect(diff(undefined, ask({ permissions: ["a"] }, { hostOps: ["mount"], emits: ["e"], publisher: "acme", hint: 1 }))).toEqual({
      widened: [{ path: "emits", added: ["e"] }, { path: "hostOps", added: ["mount"] }, { path: "optional", added: ["acme/Other"] }, { path: "requested.permissions", added: ["a"] }, { path: "requires", added: ["acme/Store@2"] }],
      relabelled: [{ path: "publisher", to: "acme" }], requiresConsent: true
    })
  })
})

describe("BEH-BR-241: the manifest of a definition", () => {
  it("says what the host compares, and what the author adds", () => {
    const made = Manifest.of(code, { activation: [{ _tag: "OnEvent", eventId: "acme/ordered" }] })
    expect(made).toEqual({
      manifestVersion: 1, id: "shop", version: "1.2.3", digest: "sha-1", provides: [{ serviceId: "acme/Plain" }, { serviceId: "acme/Second" }],
      requires: [{ serviceId: "acme/Store@2", version: "2.1.0", range: "^2.0", methods: StoreAt.descriptor.methods, schemas }], optional: [{ serviceId: "acme/Other" }], activation: [{ _tag: "OnEvent", eventId: "acme/ordered" }]
    })
    expect(JSON.parse(JSON.stringify(made))).toEqual(made)
    expect(problemOf(Object.assign({}, code, { manifest: made }))).toBeUndefined()
  })
  it("names a contract that is provided, and one that is required without a range", () => {
    const { provides } = Manifest.of({ ...code, requires: [], provides: [StoreAt] }), { requires } = Manifest.of({ ...code, requires: [StoreAt] })
    expect([provides, requires]).toEqual([
      [{ serviceId: "acme/Store@2", version: "2.1.0", methods: StoreAt.descriptor.methods, schemas }], [{ serviceId: "acme/Store@2", version: "2.1.0", methods: StoreAt.descriptor.methods, schemas, range: "^2.1.0" }]
    ])
  })
  it("is refused without a version, and with a detail that no manifest may have", () => {
    expect(() => Manifest.of({ ...code, meta: {} })).toThrow("Manifest.of: plugin shop has no meta.version")
    expect(() => Manifest.of(code, untyped<Manifest.ManifestDetails>({ activation: "always" }))).toThrow("Manifest.of: plugin shop: manifest: activation is missing, or not what it should be")
  })
})
