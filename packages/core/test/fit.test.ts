// Whether a provider will do for whoever asks (BEH-BR-006, 038, 151, 229), and what each way to ask makes of that.
import { describe, expect } from "@effect/vitest"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { Contract, Interception, MandatoryInterception, Plugin } from "../src/index.js"
import { fitOf, type Asked } from "../src/Fit.js"
import type { Interceptions, MandatoryInterceptions } from "../src/Interception.js"
import { realmOf } from "../src/Realm.js"
import type { Provider } from "../src/Registration.js"
import { toCaller, toPlugin } from "../src/Wrapping.js"
import { containing, entry, errorOf, installed, logged, settle, the } from "./support.js"
import { it } from "./watched.js"
import { world } from "./world.js"

interface AuditShape { readonly append: (line: string) => Effect.Effect<number> }
class Audit extends Context.Service<Audit, AuditShape>()("test/Audit@2") {}
/** From a second copy of the package that defines it. */
class Copy extends Context.Service<Audit, AuditShape>()("test/Audit@2") {}
class Other extends Context.Service<Other, string>()("test/Other") {}
type Key = Context.Key<Audit, AuditShape>
const text = Contract.method({ payload: Schema.String, success: Schema.Number }), impl: AuditShape = { append: (line) => Effect.succeed(line.length) }
const at = (version: string, key: Key = Audit) => Contract.makeUnchecked(key, { version, methods: { append: text } })

describe("without a host", () => {
  const asks = (...keys: ReadonlyArray<Key>): ReadonlyArray<Asked> => keys.map((key) => ({ key, by: "consumer" })), wraps = (...keys: ReadonlyArray<Key>): ReadonlyArray<Asked> => keys.map((key) => ({ key, by: "interception" }))
  it("BEH-BR-006, 229: two contracts are compared by version, and a plain key with anything by object", () => {
    for (const [asked, offered, state] of [
      [Audit, Audit, "fits"], [Audit, Copy, "other key"],
      [at("2.1.0"), at("2.1.0", Copy), "fits"], [at("2.1.0"), at("2.2.0", Copy), "fits"], [at("2.2.0"), at("2.1.0"), "other version"],
      [Audit, at("2.1.0"), "fits"], [Audit, at("2.1.0", Copy), "other key"],
      // Without a version it satisfies no range, be it the same object.
      [at("2.1.0"), Audit, "other version"], [at("2.1.0"), Copy, "other key"],
      [at("2.1.0").range("~2.1"), at("2.2.0"), "other version"], [Audit, Contract.at(at("2.1.0"), "2.0.0", { methods: ["append"] }), "fits"]
    ] as const) expect([asked, offered, fitOf(asks(asked), offered).state]).toEqual([asked, offered, state])
    expect(fitOf([], Audit)).toEqual({ state: "fits" })
  })
  it("BEH-BR-038, 151: all that ask are held to both, the key object goes before any version, and the first version that does not fit is named", () => {
    const offered = at("2.1.0")
    expect(fitOf([...asks(at("2.3.0")), ...wraps(Copy)], offered)).toEqual({ state: "other key" })
    expect(fitOf([...asks(Audit), ...wraps(at("2.3.0"), Copy)], offered)).toEqual({ state: "other key" })
    expect(fitOf([...asks(at("2.3.0")), ...wraps(at("2.4.0"))], offered)).toMatchObject({ state: "other version", by: "consumer", required: { range: "^2.3.0" }, mismatch: { provided: "2.1.0" } })
    expect(fitOf([...asks(Audit), ...wraps(at("2.0.0"), at("2.4.0"), at("2.3.0"))], offered)).toMatchObject({ state: "other version", by: "interception", required: { range: "^2.4.0" } })
    expect(fitOf(asks(at("2.0.0"), at("2.5.0")), offered)).toMatchObject({ state: "other version", by: "consumer", required: { range: "^2.5.0" } })
  })
  it("BEH-BR-151, 260: a recipient is held to what would wrap the service for it, and to nothing else", () => {
    const same = <S>(x: S) => x, ordinary = (key: Key): Interceptions => [Interception.replace(key, same)], mandatory = (key: Key, appliesTo: "plugins" | "all" = "all"): MandatoryInterceptions => [MandatoryInterception.replace(key, same, { appliesTo })]
    const from: Provider = { owner: "base", key: at("2.1.0"), services: Context.make(Audit, impl) }, realm = realmOf("x", { isolate: [Audit], mandatoryInterceptions: mandatory(at("2.3.0")) })
    const { add, registry } = world(), registration = add("p", Other), { status } = registration
    if (status.state !== "active") throw new Error("it runs")
    const owner = { registration, running: status.running }, host = (own: { readonly interceptions?: Interceptions; readonly mandatoryInterceptions?: MandatoryInterceptions }) => ({ ...registry, ...own })
    const stateFor = (recipient: ReturnType<typeof toPlugin>) => recipient.fitOf([Audit], from).state
    expect([stateFor(toPlugin(registry, owner)), stateFor(toCaller(registry, undefined, registration.realm))]).toEqual(["fits", "fits"])
    // An ordinary one is for plugins alone.
    expect([stateFor(toPlugin(host({ interceptions: ordinary(Copy) }), owner)), stateFor(toCaller(host({ interceptions: ordinary(Copy) }), owner, registration.realm))]).toEqual(["other key", "fits"])
    expect([stateFor(toPlugin(host({ mandatoryInterceptions: mandatory(Copy) }), owner)), stateFor(toCaller(host({ mandatoryInterceptions: mandatory(Copy) }), undefined, registration.realm))]).toEqual(["other key", "other key"])
    expect(stateFor(toCaller(host({ mandatoryInterceptions: mandatory(Copy, "plugins") }), undefined, registration.realm))).toBe("fits")
    expect(stateFor(toCaller(registry, undefined, realm))).toBe("other version")
    expect(stateFor(toPlugin(host({ interceptions: [Interception.replace(Other, same)] }), owner))).toBe("fits")
  })
})

/** A plugin that provides the service, and one that may use it, as it is wrapped by `around`. */
const pair = (offered: Key, asked: Key, around: ReadonlyArray<Key> = [], options: { readonly onFailure?: "ignore"; readonly realm?: string } = {}) => Effect.gen(function* () {
  const { host } = yield* installed([], { mandatoryInterceptions: around.map((key) => MandatoryInterception.replace(key, (x) => x)) }), { onFailure, realm } = options, ran: Array<string> = [], given: Array<Plugin.OptionalService<AuditShape>> = []
  const provides = (key: Key) => Plugin.fromLayer({ id: "audit", requires: [], provides: [key] }, () => Layer.succeed(key, impl))
  const into = realm === undefined ? host : yield* host.realms.open(realm, { isolate: [Audit] })
  yield* into.install(provides(offered))
  yield* into.install(Plugin.fromLayer({ id: "user", requires: [], provides: [], optional: [asked] }, () => Layer.effectDiscard(Effect.gen(function* () {
    given.push(yield* Plugin.Optional(asked))
    yield* (yield* Plugin.Runtime).whenAvailable({ audit: asked }, () => Effect.sync(() => { ran.push("ran") }), { name: "x", ...(onFailure && { onFailure }) })
  }))), { onFailure: "report" })
  yield* settle
  return { host, into, provides, ran, audit: the(given[0]) }
})
/** Each has a key of another object, and one that asks for a version which is not there. */
const BOTH: ReadonlyArray<readonly [string, Key, Key, ReadonlyArray<Key>]> = [
  ["a plain key of another object provides what is asked for with a contract", Copy, at("2.1.0"), []],
  ["an interception has another key object, and another one is for another version", at("2.1.0"), Audit, [at("2.3.0"), Copy]],
  ["an interception has another key object, and the version is not the one asked for", at("2.1.0"), at("2.3.0"), [Copy]],
  ["an interception with a contract wraps what a plain key of another object provides", Copy, Copy, [at("2.1.0")]]
]
describe("BEH-BR-130, 131, 134, 229: an optional service under another key object is there and its use fails, whatever its version", () => {
  for (const [name, offered, asked, around] of BOTH) {
    it.effect(`isThere, use: ${name}`, () => Effect.gen(function* () {
      const { audit, host } = yield* pair(offered, asked, around)
      expect([yield* audit.isThere, yield* errorOf(audit.use(() => Effect.die("ran")))]).toMatchObject([true, { _tag: "KeyMismatch", serviceId: "test/Audit@2" }])
      expect(yield* errorOf(host.use(asked, () => Effect.die("ran")))).toMatchObject({ _tag: "KeyMismatch" })
    }))
    it.effect(`whenAvailable: ${name}`, () => Effect.gen(function* () {
      const { host, ran } = yield* pair(offered, asked, around)
      expect([yield* entry(host, "user"), ran]).toMatchObject([{ state: "failed", failure: { phase: "runtime", message: containing("whenAvailable x: test/Audit@2") } }, []])
    }))
  }
  it.effect("under \"ignore\" the run comes once the right one is there", () => Effect.gen(function* () {
    const { audit, host, provides, ran } = yield* pair(Copy, at("2.1.0"), [], { onFailure: "ignore" })
    expect([(yield* entry(host, "user"))?.state, ran]).toEqual(["active", []])
    yield* host.plugin("audit").replace(provides(at("2.1.0")), { configFrom: "source" })
    yield* settle
    expect([yield* audit.use(({ append }) => append("four")), ran]).toEqual([Option.some(4), ["ran"]])
  }))
})

it.effect("BEH-BR-081, 131: what is told of an optional service of another version names the realm, whoever finds out first", () => {
  const { layer, lines } = logged()
  return Effect.gen(function* () {
    yield* pair(at("2.1.0"), at("2.3.0"), [], { realm: "x" })
    expect(lines.filter((line) => line.includes("goes without"))).toEqual(["Warn Bridger: plugin user goes without an optional service: test/Audit@2 ^2.3.0 is not available in realm x: plugin audit of realm x provides 2.1.0"])
  }).pipe(Effect.provide(layer))
})
