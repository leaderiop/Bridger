// Services with a version, and which of them fit together (references/core behaviour 26).
import { expect } from "@effect/vitest"
import { Context, Effect, Exit, Layer, Option, Schema, Scope, Stream } from "effect"
import { Bridger, Contract, Interception, Plugin } from "../src/index.js"
import { mismatchOf, providedBy, requiredBy } from "../src/Contract.js"
import { closable, containing, entry, errorOf, failureOf, id, loaded, matching, problemOf, settle, the, untyped } from "./support.js"
import { it } from "./watched.js"

interface AuditShape { readonly append: (line: string) => Effect.Effect<number> }
class Audit extends Context.Service<Audit, AuditShape>()("test/Audit@2") {}
class Plain extends Context.Service<Plain, AuditShape>()("test/Plain") {}
const text = Contract.method({ payload: Schema.String, success: Schema.Number }), impl: AuditShape = { append: (line) => Effect.succeed(line.length) }
/** The contract as its version `version` declares it, with these methods beside `append`. */
const audit = (version: string, more: ReadonlyArray<string> = [], spec: Contract.MethodSpec = text, key: Context.Key<Audit, AuditShape> = Audit) =>
  Contract.makeUnchecked(key, { version, methods: { append: text, ...Object.fromEntries(more.map((name) => [name, spec])) } })
type Offer = Contract.Contract<Audit, AuditShape> | Contract.ContractProvision<Audit, AuditShape> | typeof Audit
const provider = (offered: Offer, name = "provider") => Plugin.fromLayer({ id: name, requires: [], provides: [offered] }, () => Layer.succeed(offered, impl))
type Asked = Contract.Contract<Audit, AuditShape> | Contract.ContractRequirement<Audit, AuditShape> | typeof Audit
const consumer = (asked: Asked, name = "consumer") => Plugin.fromLayer({ id: name, requires: [asked], provides: [] }, () => Layer.effectDiscard(Effect.flatMap(asked, ({ append }) => append("hello"))))
const refused = (call: Effect.Effect<unknown, unknown>) => errorOf(call)

it.effect("BEH-BR-225: a contract is the key it was made for, with what it says as plain data", () => Effect.gen(function* () {
  const contract = Contract.make(Audit, { version: "2.3.0", methods: { append: Contract.method({ payload: Schema.String, success: Schema.Number, timeout: "2 seconds" }) } })
  expect([contract.key, contract.name, contract.version, contract.local]).toEqual(["test/Audit@2", "test/Audit", "2.3.0", false])
  expect(contract.serviceKey).toBe(Audit)
  expect(contract.invalid).toBeUndefined()
  expect(contract.descriptor).toEqual({ serviceId: "test/Audit@2", name: "test/Audit", version: "2.3.0", methods: ["append"], timeouts: [{ method: "append", millis: 2000 }], schemaVersion: "2.3.0", local: false, schemas: [{ method: "append", digest: matching(/^[0-9a-f]{16}$/), shapes: { payload: { schema: { type: "string" }, definitions: {} }, success: Contract.make(Audit, { version: "2.0.0", methods: { append: text } }).descriptor.schemas[0]?.shapes?.success, stream: false } }] })
  expect(JSON.parse(JSON.stringify(contract.descriptor))).toEqual(contract.descriptor)
  for (const key of [contract, contract.range("^2.1"), Contract.at(contract, "2.1.0", { methods: ["append"] })]) {
    expect([key.key, Context.isKey(key)]).toEqual(["test/Audit@2", true])
    expect(yield* Effect.provideService(Effect.flatMap(key, ({ append }) => append("four")), Audit, impl)).toBe(4)
    expect(Context.get(Context.make(key, impl), Audit)).toBe(impl)
  }
  expect(audit("2.0.0", ["b", "a", "B"]).descriptor.methods).toEqual(["B", "a", "append", "b"])
}))

it("BEH-BR-225, 227, 234: what is wrong with a contract, or with where it stands, refuses the definition and throws nothing", () => {
  const key = (serviceId: string) => Context.Service<Audit, AuditShape>(serviceId), sound = audit("2.3.0", ["read"])
  const of = (serviceId: string, version = "2.0.0", methods: Contract.Methods = { append: text }) => Contract.makeUnchecked(key(serviceId), { version, methods })
  const said = (given: Partial<Plugin.Any>) => problemOf(loaded(given))
  const wrong: ReadonlyArray<readonly [Contract.Contract<Audit, AuditShape>, string]> = [
    [of("test/Audit"), "does not end with"], [of("@2"), "does not end with"], [of("test/Audit@02", "2.0.0"), "does not end with"], [of("test/Audit@3"), "not of the major"],
    [of("test/Audit@2", "2.0"), "not a version"], [of("test/Audit@2", "2.0.0-rc.1"), "not a version"], [of("test/Audit@2", "2.01.0"), "not a version"], [of("test/Audit@2", "2.0.0", {}), "no methods"],
    ...([0, "forever", Infinity, -1] as const).map((timeout) => [of("test/Audit@2", "2.0.0", { append: { ...text, timeout: timeout === "forever" ? Infinity : timeout } }), "the timeout of append"] as const)
  ]
  for (const [contract, reason] of wrong) {
    expect(contract.invalid).toContain(reason)
    for (const given of [{ requires: [contract] }, { provides: [contract] }, { optional: [contract] }, { requires: [contract.range("^2.0")] }]) expect(said(given)).toMatch(new RegExp(`^contract ${contract.key}: .*${reason}`))
  }
  for (const range of ["^3", "~3.0", "3.0.0", "^1.9"]) for (const list of ["requires", "optional"] as const) expect(said({ [list]: [sound.range(range)] })).toContain("not of the major")
  for (const range of ["", "2", "2.3", "~2", "^2.x", ">=2", "^2 || ^3", "^02", "2.3.0 "]) expect(said({ requires: [sound.range(range)] })).toContain("is not a range")
  expect(said({ provides: [sound.range("^2")] })).toContain("a range stands in provides")
  const at = (version: string, methods: ReadonlyArray<string> = ["append"]) => Contract.at(sound, version, { methods: untyped<never>(methods) })
  for (const list of ["requires", "optional"] as const) expect(said({ [list]: [at("2.1.0")] })).toContain(`stands in ${list}`)
  for (const [version, reason] of [["1.9.0", "not a version of its major"], ["3.0.0", "not a version of its major"], ["2.1", "not a version of its major"], ["2.3.1", "is above 2.3.0"], ["2.10.0", "is above 2.3.0"]] as const) expect(said({ provides: [at(version)] })).toContain(reason)
  for (const methods of [[], ["append", "write"]]) expect(said({ provides: [at("2.1.0", methods)] })).toContain("the methods at 2.1.0")
  for (const provides of [[at("2.3.0")], [at("2.0.0", ["read"])], [sound]]) expect(said({ provides })).toBeUndefined()
  expect(said({ requires: [sound, sound.range("^2.1")] })).toContain("twice")
})

it("BEH-BR-226: a range is one interval within a major", () => {
  const cases: ReadonlyArray<readonly [string, ReadonlyArray<string>, ReadonlyArray<string>]> = [
    ["2.3.1", ["2.3.1"], ["2.3.0", "2.3.2", "2.4.0"]], ["^2", ["2.0.0", "2.99.99"], ["1.9.9", "3.0.0"]], ["^2.3", ["2.3.0", "2.10.0"], ["2.2.9", "3.0.0"]], ["^2.3.1", ["2.3.1", "2.3.10", "2.4.0"], ["2.3.0", "3.0.0"]],
    ["~2.3", ["2.3.0", "2.3.9"], ["2.2.0", "2.4.0"]], ["~2.3.1", ["2.3.1"], ["2.3.0", "2.4.0"]], ["^0.3", ["0.3.0", "0.3.9"], ["0.2.0", "0.4.0", "1.0.0"]], ["^0.0.3", ["0.0.3", "0.0.4"], ["0.0.2", "0.1.0"]], ["~0.3", ["0.3.1"], ["0.4.0"]], ["0.0.0", ["0.0.0"], ["0.0.1"]],
    ["^0", [], ["0.0.0", "0.1.0"]], ["*", [], ["1.0.0"]], ["^2", [], ["2.0", "2.0.0-rc", "v2.0.0", "02.0.0", "", " 2.0.0"]]
  ]
  for (const [range, inside, outside] of cases) {
    for (const version of inside) expect([range, version, Contract.satisfies(version, range)]).toEqual([range, version, true])
    for (const version of outside) expect([range, version, Contract.satisfies(version, range)]).toEqual([range, version, false])
  }
  expect(Contract.maxSatisfying(["2.9.0", "bad", "2.10.0", "2.2.0", "3.0.0"], "^2")).toEqual(Option.some("2.10.0"))
  expect(Contract.maxSatisfying(["1.0.0"], "^2")).toEqual(Option.none())
  expect(Contract.maxSatisfying(["2.0.0"], "bad")).toEqual(Option.none())
})

it("BEH-BR-228: a digest tells what goes over the wire, and nothing else", () => {
  const digest = (spec: Partial<Contract.MethodSpec>) => audit("2.0.0", ["x"], { ...text, ...spec }).descriptor.schemas.find(({ method }) => method === "x")?.digest
  const S = Schema.String, same = digest({ payload: Schema.Struct({ a: S, title: S }) })
  expect(digest({ payload: Schema.Struct({ title: S, a: S.annotate({ title: "A", description: "The a", examples: ["x"] }) }).annotate({ description: "All" }) })).toBe(same)
  const others = [
    digest({ payload: Schema.Struct({ a: S, title: Schema.Number }) }), digest({ payload: Schema.Struct({ a: S }) }), digest({ payload: Schema.Struct({ a: S, title: Schema.optionalKey(S) }) }),
    digest({ success: Schema.Struct({ a: S, title: S }) }), digest({}), digest({ error: S }), digest({ stream: true }), digest({ payload: Schema.Literal("title") }), digest({ payload: Schema.Literal("other") }),
    digest({ payload: Schema.Struct({ description: S }) }), digest({ payload: Schema.Struct({ examples: S }) }), digest({ digest: "mine" })
  ]
  expect(new Set([same, ...others]).size).toBe(others.length + 1)
  expect(others.at(-1)).toBe("mine")
  // One that has no JSON Schema is not compared.
  const broken: Contract.MethodSpec = { ...text, get payload(): never { throw new Error("none") } }
  expect(() => digest(broken)).toThrow("none")
})

it("BEH-BR-228: a provider fits when its version is in range, no method is missing and none has another schema", () => {
  const other = Contract.method({ payload: Schema.Number, success: Schema.Number })
  const fit = (required: Asked, provided: Offer) => {
    const mismatch = mismatchOf(the(requiredBy(required)), providedBy(provided))
    return mismatch && [mismatch.provided, mismatch.missingMethods, mismatch.mismatchedMethods]
  }
  const mine = audit("2.3.0", ["read", "find"])
  expect(fit(mine, mine)).toBeUndefined()
  expect(fit(mine, audit("2.4.0", ["read", "find", "tail"]))).toBeUndefined()
  expect(fit(mine, audit("2.2.0", ["read", "find"]))).toEqual(["2.2.0", [], []])
  expect(fit(mine, audit("2.4.0"))).toEqual(["2.4.0", ["find", "read"], []])
  expect(fit(mine, Contract.at(mine, "2.3.0", { methods: ["append"] }))).toEqual(["2.3.0", ["find", "read"], []])
  // My copy is newer than the provider, which need not have what I say that I can do without.
  expect(fit(mine.range("^2.1"), audit("2.1.0"))).toEqual(["2.1.0", ["find", "read"], []])
  const sometimes = untyped<never>(["read", "find"])
  expect(fit(mine.range("^2.1", { sometimes }), audit("2.1.0"))).toBeUndefined()
  expect(fit(mine.range("^2.1", { sometimes }), audit("2.1.0", ["read"], other))).toEqual(["2.1.0", [], ["read"]])
  expect(fit(mine, audit("2.3.0", ["read", "find"], other))).toEqual(["2.3.0", [], ["find", "read"]])
  expect(fit(mine, Audit)).toEqual([undefined, [], []])
  expect([requiredBy(Audit), requiredBy(Contract.at(mine, "2.0.0", { methods: untyped<never>(["read"]) })), providedBy(mine.range("^2"))]).toEqual([undefined, undefined, undefined])
})

// The table of BEH-BR-230. Each says what 2.3 has and what 2.4 has instead.
it("BEH-BR-228, 230: a later version may add an optional field to a payload and any field to a success, and nothing else", () => {
  const S = Schema.String, N = Schema.Number, O = Schema.optionalKey, a = Schema.Struct({ a: S }), more = Schema.Struct({ a: S, b: O(N) }), most = Schema.Struct({ a: S, b: N })
  class Refused extends Schema.TaggedError<Refused>()("Refused", { why: S }) {}
  class Wider extends Schema.TaggedError<Wider>()("Refused", { why: S, at: O(S) }) {}
  interface Tree { readonly name: string; readonly nodes: ReadonlyArray<Tree> }
  interface Bigger { readonly name: string; readonly nodes: ReadonlyArray<Bigger>; readonly size?: number }
  const tree: Schema.Codec<Tree> = Schema.Struct({ name: S, nodes: Schema.Array(Schema.suspend((): Schema.Codec<Tree> => tree)) }).annotate({ identifier: "Tree" })
  const bigger: Schema.Codec<Bigger> = Schema.Struct({ name: S, nodes: Schema.Array(Schema.suspend((): Schema.Codec<Bigger> => bigger)), size: O(N) }).annotate({ identifier: "Bigger" })
  const forest: Schema.Codec<unknown> = Schema.Struct({ name: N, nodes: Schema.Array(Schema.suspend((): Schema.Codec<unknown> => forest)) }).annotate({ identifier: "Forest" })
  type Spec = Partial<Contract.MethodSpec>
  const allowed: Record<string, readonly [Spec, Spec]> = {
    "an optional field of a payload": [{ payload: a }, { payload: more }],
    "the first field of an empty payload": [{ payload: Schema.Struct({}) }, { payload: Schema.Struct({ b: O(N) }) }],
    "an optional field of a success": [{ success: a }, { success: more }], "a field of a success": [{ success: a }, { success: most }],
    "within a list": [{ payload: Schema.Array(a), success: Schema.Array(a) }, { payload: Schema.Array(more), success: Schema.Array(most) }],
    "within a field": [{ payload: Schema.Struct({ x: a }) }, { payload: Schema.Struct({ x: more }) }],
    "within a record": [{ payload: Schema.Record(S, a) }, { payload: Schema.Record(S, more) }],
    "within one of several": [{ success: Schema.NullOr(a) }, { success: Schema.NullOr(most) }],
    "within what has a name": [{ payload: a.annotate({ identifier: "Old" }) }, { payload: more.annotate({ identifier: "New" }) }],
    "that a schema has a name": [{ payload: a }, { payload: more.annotate({ identifier: "a/b~c" }) }],
    "within what contains itself": [{ payload: tree, success: tree }, { payload: bigger, success: bigger }],
    "beside an error that stays": [{ payload: a, error: Refused }, { payload: more, error: Refused }]
  }
  const refusedOnes: Record<string, readonly [Spec, Spec]> = {
    "a required field of a payload": [{ payload: a }, { payload: most }], "a field less": [{ payload: more }, { payload: a }], "a field less in a success": [{ success: most }, { success: a }],
    "a field that becomes required": [{ payload: more }, { payload: most }], "a field that becomes optional": [{ success: most }, { success: more }],
    "a field of another type": [{ payload: a }, { payload: Schema.Struct({ a: N, b: O(N) }) }], "another type": [{ success: S }, { success: N }], "no payload before": [{ payload: Schema.Void }, { payload: Schema.Struct({ b: O(N) }) }],
    "a literal more": [{ success: Schema.Literals(["x"]) }, { success: Schema.Literals(["x", "y"]) }], "a literal less": [{ payload: Schema.Literals(["x", "y"]) }, { payload: Schema.Literals(["x"]) }],
    "one more of several": [{ success: Schema.Union([S, N]) }, { success: Schema.Union([S, N, Schema.Boolean]) }],
    // The older side reads "b" as one of its numbers.
    "a field where any other name had a meaning": [{ success: Schema.StructWithRest(a, [Schema.Record(S, Schema.Union([S, N]))]) }, { success: Schema.StructWithRest(most, [Schema.Record(S, Schema.Union([S, N]))]) }],
    "an error": [{}, { error: Refused }], "no error": [{ error: Refused }, {}], "a field of an error": [{ error: Refused }, { error: Wider }],
    "a stream": [{ payload: a }, { payload: more, stream: true }], "what contains itself, with another field": [{ payload: tree }, { payload: forest }],
    "a digest of one's own": [{ payload: a, digest: "1" }, { payload: more, digest: "2" }], "a digest of one side": [{ payload: a }, { payload: more, digest: "2" }]
  }
  const fits = (mine: Contract.Contract<Audit, AuditShape>, theirs: Offer) => mismatchOf(the(requiredBy(mine.range("^2.1"))), providedBy(theirs)) === undefined
  const at = (version: string, spec: Spec) => audit(version, ["x"], { ...text, ...spec })
  for (const [cases, fit] of [[allowed, true], [refusedOnes, false]] as const) for (const [name, [was, is]] of Object.entries(cases)) {
    // Either side may be the one that is ahead.
    expect([name, fits(at("2.3.0", was), at("2.4.0", is)), fits(at("2.4.0", is), at("2.3.0", was))]).toEqual([name, fit, fit])
    // The direction counts, and one version means one thing.
    if (fit) expect([name, fits(at("2.4.0", was), at("2.3.0", is)), fits(at("2.3.0", was), at("2.3.0", is)), fits(at("2.3.0", is), at("2.3.0", was))]).toEqual([name, false, false, false])
  }
  // What speaks an earlier version has the schemas of its own, later copy.
  const later = Contract.at(at("2.4.0", { payload: more }), "2.1.0", { methods: untyped<never>(["append", "x"]) })
  expect([fits(at("2.3.0", { payload: a }), later), fits(at("2.3.0", { payload: most }), later)]).toEqual([true, false])
})

it.effect("BEH-BR-230: a provider can move to a minor version with a new optional field while its consumer runs", () => Effect.gen(function* () {
  const { host } = yield* closable(), asks = (payload: Contract.MethodSpec["payload"], version: string) => Contract.makeUnchecked(Audit, { version, methods: { append: { ...text, payload } } })
  const old = asks(Schema.Struct({ line: Schema.String }), "2.3.0"), added = asks(Schema.Struct({ line: Schema.String, level: Schema.optionalKey(Schema.String) }), "2.4.0")
  yield* host.install(provider(old))
  yield* host.install(consumer(old))
  yield* host.plugin("provider").replace(provider(added))
  yield* host.awaitIdle()
  expect((yield* entry(host, "consumer"))?.state).toBe("active")
  expect(yield* refused(host.plugin("provider").replace(provider(asks(Schema.Struct({ line: Schema.String, level: Schema.String }), "2.4.0"))))).toMatchObject({ _tag: "IncompatibleContract", provided: "2.4.0", mismatchedMethods: ["append"] })
  // It is plain data all the way, as a companion sends it.
  expect(JSON.parse(JSON.stringify((yield* host.plugin("provider").inspect).contracts))).toEqual({ requires: [], provides: [added.descriptor] })
}))

it.effect("INV-BR-031, BEH-BR-228: whoever comes second is refused, by install, replace and enable, and nothing changes", () => Effect.gen(function* () {
  const { host } = yield* closable()
  yield* host.install(provider(audit("2.1.0")))
  const { revision } = yield* host.awaitIdle()
  const mismatch = { _tag: "IncompatibleContract", serviceId: "test/Audit@2", dependent: id("consumer"), provider: id("provider"), required: "^2.3.0", provided: "2.1.0", missingMethods: [], mismatchedMethods: [] }
  expect(yield* refused(host.install(consumer(audit("2.3.0"))))).toMatchObject(mismatch)
  expect((yield* host.snapshot).revision).toBe(revision)
  yield* host.install(consumer(audit("2.3.0")), { disabled: true })
  expect(yield* refused(host.plugin("consumer").enable({ onFailure: "report" }))).toMatchObject(mismatch)
  yield* host.plugin("provider").replace(provider(audit("2.3.0")), { onFailure: "report" })
  yield* host.plugin("consumer").enable({ onFailure: "report" })
  yield* host.awaitIdle()
  expect((yield* entry(host, "consumer"))?.state).toBe("active")
  expect(yield* refused(host.plugin("provider").replace(provider(audit("2.2.0")), { onFailure: "report" }))).toMatchObject({ ...mismatch, provided: "2.2.0" })
  expect(yield* refused(host.plugin("provider").replace(provider(Audit), { onFailure: "report" }))).toMatchObject({ _tag: "IncompatibleContract", missingMethods: [] })
  expect(yield* refused(host.plugin("consumer").replace(consumer(audit("2.4.0")), { onFailure: "report" }))).toMatchObject({ required: "^2.4.0", provided: "2.3.0" })
  // Off, it binds nobody, and is checked when it comes back.
  yield* host.plugin("consumer").disable()
  yield* host.plugin("provider").replace(provider(audit("2.2.0")), { onFailure: "report" })
  expect(yield* refused(host.plugin("consumer").enable({ onFailure: "report" }))).toMatchObject({ provided: "2.2.0" })
  yield* host.plugin("provider").remove()
  yield* host.plugin("consumer").enable({ onFailure: "report" })
  expect(yield* refused(host.install(provider(audit("2.2.0"))))).toMatchObject({ ...mismatch, provided: "2.2.0" })
  expect((yield* entry(host, "consumer"))?.state).toBe("waiting")
}))

it.effect("BEH-BR-228: the first bad pair is named: as the one that requires, in its order, and then by who requires it", () => Effect.gen(function* () {
  const { host } = yield* closable(), B = Context.Service<string, string>("test/B@1"), C = Context.Service<string, string>("test/C@1")
  const one = (key: Context.Key<string, string>, version: string) => Contract.makeUnchecked(key, { version, methods: { get: text } })
  const plugin = (name: string, requires: Plugin.Keys, provides: Plugin.Keys) => loaded({ id: name, requires, provides })
  yield* host.install(plugin("b", [], [one(B, "1.0.0")]), { onFailure: "report" })
  yield* host.install(plugin("c", [], [one(C, "1.0.0")]), { onFailure: "report" })
  for (const name of ["z", "y"]) yield* host.install(consumer(audit("2.5.0"), name))
  yield* (yield* host.realms.open("a-realm", { isolate: [] })).install(consumer(audit("2.6.0"), "y"))
  // Another service, to one that has a provider of its own there.
  yield* (yield* host.realms.open("apart", { isolate: [Audit] })).install(consumer(audit("2.7.0"), "a"))
  const both = plugin("new", [one(C, "1.2.0"), one(B, "1.1.0")], [audit("2.0.0")])
  expect(yield* refused(host.install(both))).toMatchObject({ serviceId: "test/C@1", dependent: id("new"), provider: id("c") })
  expect(yield* refused(host.install({ ...both, requires: [one(C, "1.0.0"), one(B, "1.1.0")] }))).toMatchObject({ serviceId: "test/B@1" })
  expect(yield* refused(host.install({ ...both, requires: [] }))).toMatchObject({ dependent: { id: "y", realm: "a-realm" }, provider: id("new"), required: "^2.6.0" })
}))

it.effect("BEH-BR-228: a definition that a replace may still go back to counts too", () => Effect.gen(function* () {
  const { host } = yield* closable(), never = Plugin.fromLayer({ ...provider(audit("2.5.0")) }, () => Layer.effect(Audit, Effect.never))
  yield* host.install(provider(audit("2.1.0")))
  yield* host.awaitIdle()
  yield* Effect.forkChild(Effect.exit(host.plugin(never).replace(never, { configFrom: "source", rollback: provider(audit("2.1.0")) })))
  yield* settle
  expect(yield* refused(host.install(consumer(audit("2.3.0"))))).toMatchObject({ _tag: "IncompatibleContract", provided: "2.1.0" })
  expect((yield* refused(host.install(consumer(audit("2.6.0").range("^2.6")))))).toMatchObject({ _tag: "IncompatibleContract", provided: "2.5.0" })
}))

it.effect("BEH-BR-229: two copies of a contract fit by version; a plain key still needs the same object", () => Effect.gen(function* () {
  class Copy extends Context.Service<Audit, AuditShape>()("test/Audit@2") {}
  const theirs = audit("2.0.0", [], text, Copy)
  for (const [offered, asked, state] of [[audit("2.1.0"), theirs, "active"], [audit("2.1.0"), Audit, "active"], [theirs, Audit, "failed"], [Audit, Audit, "active"]] as const) {
    const { host, close } = yield* closable()
    yield* host.install(provider(offered))
    yield* host.install(consumer(asked), { onFailure: "report" })
    yield* host.awaitIdle()
    expect(yield* entry(host, "consumer")).toMatchObject(state === "active" ? { state } : { state, failure: { code: "KeyMismatch" } })
    yield* close
  }
}))

it.effect("BEH-BR-229: an optional service of the wrong version is as good as absent, until a fitting one comes", () => Effect.gen(function* () {
  const { host } = yield* closable(), seen: Array<string> = []
  let service!: Plugin.OptionalService<AuditShape>
  const wants = audit("2.3.0")
  yield* host.install(provider(audit("2.1.0")))
  yield* host.install(Plugin.fromLayer({ id: "consumer", requires: [], optional: [wants], provides: [] }, () => Layer.effectDiscard(Effect.gen(function* () {
    service = yield* Plugin.Optional(wants)
    yield* (yield* Plugin.Runtime).whenAvailable({ service: wants }, () => Effect.sync(() => { seen.push("there") }))
  }))))
  yield* host.awaitIdle()
  expect([yield* service.isThere, yield* service.use(({ append }) => append("four")), seen]).toEqual([false, Option.none(), []])
  yield* host.plugin("provider").replace(provider(audit("2.3.0")))
  yield* host.awaitIdle()
  yield* settle
  expect([yield* service.isThere, yield* service.use(({ append }) => append("four")), seen]).toEqual([true, Option.some(4), ["there"]])
  // From outside a contract asks the same.
  expect(yield* host.use(wants, ({ append }) => append("four"))).toBe(4)
  expect(yield* refused(host.use(audit("2.4.0"), () => Effect.void))).toMatchObject({ _tag: "ServiceUnavailable", provider: { state: "other-version", required: "^2.4.0" } })
  expect(yield* refused(host.useAll({ a: wants, b: wants.range("~2.4") }, () => Effect.void))).toMatchObject({ _tag: "ServiceUnavailable" })
}))

it.effect("BEH-BR-227: the base declares its versions where it lists its services", () => Effect.gen(function* () {
  const made = (key: Context.Key<Audit, AuditShape>) => closable({ base: Bridger.base({ provides: [key, Plain], build: Layer.merge(Layer.succeed(Audit, impl), Layer.succeed(Plain, impl)) }) })
  const { host } = yield* made(audit("2.2.0"))
  yield* host.install(consumer(audit("2.2.0")))
  yield* host.install(consumer(Audit, "plain"))
  yield* host.awaitIdle()
  expect((yield* host.plugin("consumer").inspect).contracts).toEqual({ requires: [{ serviceId: "test/Audit@2", range: "^2.2.0", bound: "2.2.0" }], provides: [] })
  expect((yield* entry(host, "plain"))?.state).toBe("active")
  expect(yield* refused(host.install(consumer(audit("2.3.0"), "other")))).toMatchObject({ provider: "base", provided: "2.2.0" })
  const undeclared = yield* refused((yield* made(Audit)).host.install(consumer(audit("2.2.0"))))
  expect(undeclared).toMatchObject({ _tag: "IncompatibleContract", provider: "base" })
  expect(undeclared).not.toHaveProperty("provided")
  expect(failureOf(yield* Effect.exit(made(audit("2.0"))))).toMatchObject({ message: containing("BridgerOptions.base: contract test/Audit@2") })
}))

it.effect("BEH-BR-232: inspect tells of the versions of a plugin, and of no plain key", () => Effect.gen(function* () {
  const { host } = yield* closable(), full = audit("2.3.0", ["read"], { ...text, timeout: "1 second" })
  yield* host.install(consumer(full.range("^2.1", { sometimes: untyped<never>(["read"]) })))
  yield* host.awaitIdle()
  expect((yield* host.plugin("consumer").inspect).contracts).toEqual({ requires: [{ serviceId: "test/Audit@2", range: "^2.1" }], provides: [] })
  yield* host.install(provider(Contract.at(full, "2.1.0", { methods: ["append"] })))
  yield* host.awaitIdle()
  expect((yield* host.plugin("consumer").inspect).contracts.requires).toEqual([{ serviceId: "test/Audit@2", range: "^2.1", bound: "2.1.0" }])
  expect((yield* host.plugin("provider").inspect).contracts.provides).toEqual([{ ...full.descriptor, version: "2.1.0", methods: ["append"], timeouts: [], schemas: full.descriptor.schemas.filter(({ method }) => method === "append") }])
}))

it.effect("BEH-BR-151, 229: an interception meets the service whatever version it is asked for with", () => Effect.gen(function* () {
  const { host } = yield* closable(), seen: Array<string> = []
  yield* host.install(provider(audit("2.0.0")))
  yield* host.install(consumer(audit("2.0.0")), { interceptions: [Interception.make({ key: Audit, wrap: (service, { id }) => { seen.push(id); return service } })] })
  yield* host.awaitIdle()
  expect(seen).toEqual(["consumer"])
}))

it("BEH-BR-225, 231: a local contract lists its members, and has nothing that goes over a wire", () => {
  interface Ledger { readonly post: () => Effect.Effect<void, never, Audit>; readonly cursors: { readonly get: () => number } }
  const key = Context.Service<Ledger, Ledger>("test/Ledger@1"), ledger = Contract.local(key, { version: "1.0.0", members: ["post", "cursors"] })
  expect([ledger.local, ledger.methods, ledger.descriptor]).toMatchObject([true, { post: { local: true }, cursors: { local: true } }, { local: true, methods: ["cursors", "post"], timeouts: [], schemas: [] }])
  expect(Contract.local(key, { version: "1.0.0", members: ["post", "cursors", "post"] }).invalid).toContain("post twice")
  expect(Contract.isLocal(key)).toBe(true)
  expect([Contract.isLocal(ledger.range("^1")), Contract.isLocal(audit("2.0.0")), Contract.isLocal(Plain)]).toEqual([true, false, false])
  expect(Object.isFrozen(Contract.parseOptions)).toBe(true)
  expect(Contract.parseOptions).toEqual({ onExcessProperty: "ignore" })
})

it("BEH-BR-235: a proposal contract has schemas and no stream", () => {
  const made = (spec: Partial<Record<keyof Contract.MethodSpec, unknown>>) => Contract.proposal(Audit, { version: "2.0.0", methods: { append: untyped<typeof text>({ ...text, ...spec }) } })
  expect(made({}).descriptor.proposal).toBe("closed")
  expect(audit("2.0.0").descriptor).not.toHaveProperty("proposal")
  expect(made({ stream: true }).invalid).toContain("a stream")
  for (const name of ["payload", "success"]) expect(made({ [name]: undefined }).invalid).toContain("no schema")
  expect(Stream.isStream(Stream.empty)).toBe(true)
})

const Script = Schema.Array(Schema.Struct({
  op: Schema.Literals(["install", "replace", "enable", "disable", "remove"]), who: Schema.Literals(["provider", "one", "two"]), minor: Schema.Literals([0, 1, 2, 3]), exact: Schema.Boolean
}))
it.effect.prop("INV-BR-031: at every revision each plugin that requires a version is with a provider that has it", [Script], ([script]) => Effect.gen(function* () {
  const scope = yield* Scope.make(), host = yield* Scope.provide(Bridger.make(), scope)
  for (const { exact, minor, op, who } of script) {
    // The later minors have more methods.
    const contract = audit(`2.${minor}.0`, ["m1", "m2", "m3"].slice(0, minor))
    const plugin = who === "provider" ? provider(contract) : consumer(exact ? contract.range(`~2.${minor}`) : contract, who)
    const call: Effect.Effect<unknown, unknown> = op === "install" ? host.install(plugin) : op === "replace" ? host.plugin(plugin).replace(plugin) : op === "enable" ? host.plugin(who).enable() : op === "disable" ? host.plugin(who).disable() : host.plugin(who).remove()
    yield* Effect.exit(call)
    const { plugins } = yield* host.awaitIdle(), on = yield* Effect.forEach(plugins.filter(({ state }) => state !== "disabled"), (p) => host.plugin(p).inspect)
    const [offered] = on.flatMap(({ contracts }) => contracts.provides)
    for (const { contracts, id, state } of on) for (const { bound, range } of contracts.requires) {
      expect([id, state]).toEqual([id, offered ? "active" : "waiting"])
      if (!offered) continue
      const [, sign, from] = /^([~^])2\.(\d)/.exec(range) ?? [], has = Number(offered.version.split(".")[1])
      expect([range, bound, sign === "~" ? has === Number(from) : has >= Number(from)]).toEqual([range, offered.version, true])
    }
  }
  yield* Scope.close(scope, Exit.void)
}), { arbitrary: { runs: 60, size: 25 } })
