// Services with a version, and which of them fit together (references/core behaviour 26).
import { expect } from "@effect/vitest"
import { Context, Effect, Exit, Layer, Option, Schema, Scope, Stream } from "effect"
import { NextConfig, Bridger, Contract, Interception, Plugin } from "../src/index.js"
import { mismatchOf, providedBy, requiredBy } from "../src/Contract.js"
import { checkDefinition } from "../src/internal/definition.js"
import { closable, containing, entry, errorOf, failureOf, id, loaded, matching, settle, the, untyped } from "./support.js"
import { it } from "./watched.js"

interface AuditShape { readonly append: (line: string) => Effect.Effect<number> }
class Audit extends Context.Service<Audit, AuditShape>()("test/Audit@2") {}
class Plain extends Context.Service<Plain, AuditShape>()("test/Plain") {}
const text = Contract.method({ payload: Schema.String, success: Schema.Number }), impl: AuditShape = { append: (line) => Effect.succeed(line.length) }
/** The contract as its version `version` declares it, with these methods beside `append`. */
const audit = (version: string, more: ReadonlyArray<string> = [], spec: Contract.MethodSpec = text, key: Context.Key<Audit, AuditShape> = Audit) =>
  Contract.makeUnchecked(key, { version, methods: { append: text, ...Object.fromEntries(more.map((name) => [name, spec])) } })
type Offer = Contract.Contract<Audit, AuditShape> | Contract.ContractProvision<Audit, AuditShape> | typeof Audit
const provider = (offered: Offer, name = "provider") => Plugin.define({ id: name, requires: [], provides: [offered], build: Layer.succeed(offered, impl) })
type Asked = Contract.Contract<Audit, AuditShape> | Contract.ContractRequirement<Audit, AuditShape> | typeof Audit
const consumer = (asked: Asked, name = "consumer") => Plugin.define({ id: name, requires: [asked], provides: [], build: Layer.effectDiscard(Effect.flatMap(asked, ({ append }) => append("hello"))) })
const refused = (call: Effect.Effect<unknown, unknown>) => errorOf(call)

it.effect("BEH-BR-225: a contract is the key it was made for, with what it says as plain data", () => Effect.gen(function* () {
  const contract = Contract.make(Audit, { version: "2.3.0", methods: { append: Contract.method({ payload: Schema.String, success: Schema.Number, timeout: "2 seconds" }) } })
  expect([contract.key, contract.name, contract.version, contract.local]).toEqual(["test/Audit@2", "test/Audit", "2.3.0", false])
  expect(contract.serviceKey).toBe(Audit)
  expect(contract.invalid).toBeUndefined()
  expect(contract.descriptor).toEqual({ serviceId: "test/Audit@2", name: "test/Audit", version: "2.3.0", methods: ["append"], timeouts: [{ method: "append", millis: 2000 }], schemas: [{ method: "append", digest: matching(/^[0-9a-f]{16}$/) }], local: false })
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
  const said = (given: Partial<Plugin.Any>) => checkDefinition(loaded(given))?.reason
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
  const at = (version: string, methods: ReadonlyArray<string> = ["append"]) => Contract.at(sound, version, { methods })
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
  // My copy is newer than the provider, which need not have what came later.
  expect(fit(mine.range("^2.1"), audit("2.1.0"))).toBeUndefined()
  expect(fit(mine.range("^2.1"), audit("2.1.0", ["read"], other))).toEqual(["2.1.0", [], ["read"]])
  expect(fit(mine, audit("2.3.0", ["read", "find"], other))).toEqual(["2.3.0", [], ["find", "read"]])
  expect(fit(mine, Audit)).toEqual([undefined, [], []])
  expect([requiredBy(Audit), requiredBy(Contract.at(mine, "2.0.0", { methods: ["read"] })), providedBy(mine.range("^2"))]).toEqual([undefined, undefined, undefined])
})

it.effect("INV-BR-031, BEH-BR-228: whoever comes second is refused, by install, replace and enable, and nothing changes", () => Effect.gen(function* () {
  const { host } = yield* closable()
  yield* host.install(provider(audit("2.1.0")))
  const { revision } = yield* host.awaitIdle()
  const mismatch = { _tag: "IncompatibleContract", serviceId: "test/Audit@2", dependent: id("consumer"), provider: id("provider"), required: "^2.3.0", provided: "2.1.0", missingMethods: [], mismatchedMethods: [] }
  expect(yield* refused(host.install(consumer(audit("2.3.0"))))).toMatchObject(mismatch)
  expect((yield* host.snapshot).revision).toBe(revision)
  yield* host.install(consumer(audit("2.3.0")), { disabled: true })
  expect(yield* refused(host.enable("consumer"))).toMatchObject(mismatch)
  yield* host.replace(provider(audit("2.3.0")))
  yield* host.enable("consumer")
  yield* host.awaitIdle()
  expect((yield* entry(host, "consumer"))?.state).toBe("active")
  expect(yield* refused(host.replace(provider(audit("2.2.0"))))).toMatchObject({ _tag: "ReplaceError", cause: { ...mismatch, provided: "2.2.0" } })
  expect(yield* refused(host.replace(provider(Audit)))).toMatchObject({ cause: { _tag: "IncompatibleContract", missingMethods: [] } })
  expect(yield* refused(host.replace(consumer(audit("2.4.0"))))).toMatchObject({ cause: { required: "^2.4.0", provided: "2.3.0" } })
  // Off, it binds nobody, and is checked when it comes back.
  yield* host.disable("consumer")
  yield* host.replace(provider(audit("2.2.0")))
  expect(yield* refused(host.enable("consumer"))).toMatchObject({ provided: "2.2.0" })
  yield* host.remove("provider")
  yield* host.enable("consumer")
  expect(yield* refused(host.install(provider(audit("2.2.0"))))).toMatchObject({ ...mismatch, provided: "2.2.0" })
  expect((yield* entry(host, "consumer"))?.state).toBe("waiting")
}))

it.effect("BEH-BR-228: the first bad pair is named: as the one that requires, in its order, and then by who requires it", () => Effect.gen(function* () {
  const { host } = yield* closable(), B = Context.Service<string, string>("test/B@1"), C = Context.Service<string, string>("test/C@1")
  const one = (key: Context.Key<string, string>, version: string) => Contract.makeUnchecked(key, { version, methods: { get: text } })
  const plugin = (name: string, requires: Plugin.Keys, provides: Plugin.Keys) => loaded({ id: name, requires, provides })
  yield* host.install(plugin("b", [], [one(B, "1.0.0")]))
  yield* host.install(plugin("c", [], [one(C, "1.0.0")]))
  for (const name of ["z", "y"]) yield* host.install(consumer(audit("2.5.0"), name))
  yield* (yield* host.defineRealm("a-realm", { isolate: [] })).install(consumer(audit("2.6.0"), "y"))
  // Another service, to one that has a provider of its own there.
  yield* (yield* host.defineRealm("apart", { isolate: [Audit] })).install(consumer(audit("2.7.0"), "a"))
  const both = plugin("new", [one(C, "1.2.0"), one(B, "1.1.0")], [audit("2.0.0")])
  expect(yield* refused(host.install(both))).toMatchObject({ serviceId: "test/C@1", dependent: id("new"), provider: id("c") })
  expect(yield* refused(host.install({ ...both, requires: [one(C, "1.0.0"), one(B, "1.1.0")] }))).toMatchObject({ serviceId: "test/B@1" })
  expect(yield* refused(host.install({ ...both, requires: [] }))).toMatchObject({ dependent: { id: "y", realm: "a-realm" }, provider: id("new"), required: "^2.6.0" })
}))

it.effect("BEH-BR-228: a definition that a replace may still go back to counts too", () => Effect.gen(function* () {
  const { host } = yield* closable(), never = Plugin.define({ ...provider(audit("2.5.0")), build: Layer.effect(Audit, Effect.never) })
  yield* host.install(provider(audit("2.1.0")))
  yield* host.awaitIdle()
  yield* Effect.forkChild(Effect.exit(host.replace(never, NextConfig.source, { rollback: provider(audit("2.1.0")) })))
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
    yield* host.install(consumer(asked))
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
  yield* host.install(Plugin.define({ id: "consumer", requires: [], optional: [wants], provides: [], build: Layer.effectDiscard(Effect.gen(function* () {
    service = yield* Plugin.Optional(wants)
    yield* (yield* Plugin.Runtime).whenAvailable({ service }, () => Effect.sync(() => { seen.push("there") }))
  })) }))
  yield* host.awaitIdle()
  expect([yield* service.isThere, yield* service.use(({ append }) => append("four")), seen]).toEqual([false, Option.none(), []])
  yield* host.replace(provider(audit("2.3.0")))
  yield* host.awaitIdle()
  yield* settle
  expect([yield* service.isThere, yield* service.use(({ append }) => append("four")), seen]).toEqual([true, Option.some(4), ["there"]])
  // From outside a contract asks the same.
  expect(yield* host.use(wants, ({ append }) => append("four"))).toBe(4)
  expect(yield* refused(host.use(audit("2.4.0"), () => Effect.void))).toMatchObject({ _tag: "ServiceUnavailable" })
  expect(yield* refused(host.useAll({ a: wants, b: wants.range("~2.4") }, () => Effect.void))).toMatchObject({ _tag: "ServiceUnavailable" })
}))

it.effect("BEH-BR-227: the base declares its versions with baseContracts", () => Effect.gen(function* () {
  const base = Context.make(Audit, impl).pipe(Context.add(Plain, impl)), made = (baseContracts: Bridger.BridgerOptions["baseContracts"]) => closable({ base, ...(baseContracts && { baseContracts }) })
  const { host } = yield* made([audit("2.2.0")])
  yield* host.install(consumer(audit("2.2.0")))
  yield* host.install(consumer(Audit, "plain"))
  yield* host.awaitIdle()
  expect((yield* host.inspect("consumer")).contracts).toEqual({ requires: [{ serviceId: "test/Audit@2", range: "^2.2.0", bound: "2.2.0" }], provides: [] })
  expect((yield* entry(host, "plain"))?.state).toBe("active")
  expect(yield* refused(host.install(consumer(audit("2.3.0"), "other")))).toMatchObject({ provider: "base", provided: "2.2.0" })
  const undeclared = yield* refused((yield* made(undefined)).host.install(consumer(audit("2.2.0"))))
  expect(undeclared).toMatchObject({ _tag: "IncompatibleContract", provider: "base" })
  expect(undeclared).not.toHaveProperty("provided")
  for (const [contracts, message] of [[[audit("2.0")], "BridgerOptions.baseContracts: contract test/Audit@2"], [[Contract.makeUnchecked(Context.Service<Audit, AuditShape>("test/None@1"), { version: "1.0.0", methods: { append: text } })], "BridgerOptions.baseContracts names test/None@1"]] as const)
    expect(failureOf(yield* Effect.exit(made(contracts)))).toMatchObject({ message: containing(message) })
}))

it.effect("BEH-BR-232: inspect tells of the versions of a plugin, and of no plain key", () => Effect.gen(function* () {
  const { host } = yield* closable(), full = audit("2.3.0", ["read"], { ...text, timeout: "1 second" })
  yield* host.install(consumer(full.range("^2.1")))
  yield* host.awaitIdle()
  expect((yield* host.inspect("consumer")).contracts).toEqual({ requires: [{ serviceId: "test/Audit@2", range: "^2.1" }], provides: [] })
  yield* host.install(provider(Contract.at(full, "2.1.0", { methods: ["append"] })))
  yield* host.awaitIdle()
  expect((yield* host.inspect("consumer")).contracts.requires).toEqual([{ serviceId: "test/Audit@2", range: "^2.1", bound: "2.1.0" }])
  expect((yield* host.inspect("provider")).contracts.provides).toEqual([{ ...full.descriptor, version: "2.1.0", methods: ["append"], timeouts: [], schemas: full.descriptor.schemas.filter(({ method }) => method === "append") }])
}))

it.effect("BEH-BR-151, 229: an interception meets the service whatever version it is asked for with", () => Effect.gen(function* () {
  const { host } = yield* closable(), seen: Array<string> = []
  yield* host.install(provider(audit("2.0.0")))
  yield* host.install(consumer(audit("2.0.0")), { intercept: [Interception.make({ key: Audit, wrap: (service, { pluginId }) => { seen.push(pluginId); return service } })] })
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
  expect(made({}).descriptor.proposal).toBe(true)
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
    const call: Effect.Effect<unknown, unknown> = op === "install" ? host.install(plugin) : op === "replace" ? host.replace(plugin) : op === "enable" ? host.enable(who) : op === "disable" ? host.disable(who) : host.remove(who)
    yield* Effect.exit(call)
    const { plugins } = yield* host.awaitIdle(), on = yield* Effect.forEach(plugins.filter(({ state }) => state !== "disabled"), (p) => host.inspect(p))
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
