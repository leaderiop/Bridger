// BEH-BR-004: what the compiler says of the usual mistakes, word for word. It must be one line that names the plugin and what is wrong.
import { expect, it } from "vitest"
import { compile } from "../../../scripts/compile.js"

const PRELUDE = `
import { Bridger, Contract, Plugin } from "@bridger/core"
import { Context, Effect, Schema, Stream } from "effect"
class Db extends Context.Service<Db, { readonly url: string }>()("app/Db") {}
class Cache extends Context.Service<Cache, { readonly get: (key: string) => Effect.Effect<string> }>()("app/Cache") {}
class Mailer extends Context.Service<Mailer, { readonly send: (to: string) => Effect.Effect<void>; readonly sent: Effect.Effect<number> }>()("app/Mailer") {}
class Gone extends Schema.TaggedError<Gone>()("Gone", {}) {}
class Reader extends Context.Service<Reader, { readonly read: (id: string) => Effect.Effect<string, Gone>; readonly all: Stream.Stream<string>; readonly hint?: string }>()("app/Reader") {}
class Shop extends Context.Service<Shop, { readonly users: { readonly drop: () => Effect.Effect<void> } }>()("app/Shop") {}
const read = (id: string) => Effect.succeed(id), all = Stream.empty
const Settings = Schema.Struct({ host: Schema.String, retries: Schema.Number })
const sent = Effect.succeed(1), send = (to: string) => Effect.log(to)
class PayKey extends Context.Service<PayKey, { readonly pay: (n: number) => Effect.Effect<void>; readonly fast: (n: number) => Effect.Effect<void> }>()("app/Pay@1") {}
const one = Contract.method({ payload: Schema.Number, success: Schema.Void }), Pay = Contract.make(PayKey, { version: "1.1.0", methods: { pay: one, fast: one } })
declare const untypedValue: any
export { Bridger, Pay, PayKey, untypedValue, Plugin, Db, Cache, Mailer, Reader, Shop, Gone, Settings, sent, send, read, all }
`
const says = (type: string) => new RegExp(`^Argument of type '[^\n]*' is not assignable to parameter of type '${type.replace(/[()|.]/g, "\\$&")}'\\.$`)

const MISTAKES: Record<string, readonly [definition: string, ...messages: ReadonlyArray<string | RegExp>]> = {
  "a service that requires does not list": [
    `{ id: "mail", requires: [Db], provides: { mailer: Mailer } }, () => Effect.gen(function* () { yield* Db; yield* Cache; return { mailer: { send, sent } } })`,
    says(`"mail: make uses app/Cache, which requires does not list"`)
  ],
  "the host, which requires does not list": [
    `{ id: "mail" }, () => Effect.asVoid(Bridger.Host)`,
    says(`"mail: make uses Bridger.Host, which requires does not list"`)
  ],
  "a service whose range says that members may be missing, by its plain key": [
    `{ id: "mail", requires: [Pay.range("^1.0", { sometimes: ["fast"] })] }, () => Effect.asVoid(PayKey)`,
    says(`"mail: make uses app/Pay@1, of which members may be missing: get it with the key that range gives"`)
  ],
  "work for a caller, without a word on what happens when it fails": [
    `{ id: "mail" }, () => Effect.flatMap(Plugin.Runtime, ({ start }) => start("send", Effect.fail(new Gone())))`,
    /Type 'Effect<never, Gone, never>' is not assignable to type '"say in the options, with onFailure, what happens to the plugin when this fails or crashes"'\.$/
  ],
  "none: the same with that word": [
    `{ id: "mail" }, () => Effect.flatMap(Plugin.Runtime, ({ start }) => Effect.andThen(start("log", Effect.log(""), { onFailure: "ignore" }), start("send", Effect.fail(new Gone()), { onFailure: "ignore" })))`
  ],
  "an optional member whose name is misspelt": [
    `{ id: "mail", provides: { reader: Reader } }, () => Effect.succeed({ reader: { read, all, hnit: "x" } })`,
    says(`"mail: make returns reader with hnit, which app/Reader does not have, and without hint: correct the name, or give the value the type of the service"`)
  ],
  "none: more than the service, when nothing of it is left out, or when that is said": [
    `{ id: "mail", provides: { reader: Reader, db: Db } }, () => { const more: (typeof Reader)["Service"] = Object.assign({ read, all }, { other: 1 }); return Effect.succeed({ reader: more, db: { url: "x", pool: 3 } }) }`
  ],
  "an Effect that nobody runs, in a group of members": [
    `{ id: "mail", provides: { shop: Shop } }, () => Effect.succeed({ shop: { users: { drop: () => Effect.sync(() => send("x")) } } })`,
    says(`"mail: make does not return app/Shop as shop: users succeeds with an Effect, a Stream or a Promise that nobody waits for"`)
  ],
  "a service of a type that nobody knows": [
    `{ id: "mail", provides: { db: Db } }, () => Effect.succeed({ db: untypedValue })`,
    says(`"mail: make returns db with a type that is not known: say its type, or correct the other errors first"`)
  ],
  "two of them": [
    `{ id: "mail", provides: { mailer: Mailer }, config: Settings }, ({ config }) => Effect.gen(function* () { yield* Db; yield* Cache; yield* Effect.log(config.host); return { mailer: { send, sent } } })`,
    says(`"mail: make uses app/Cache, which requires does not list" | "mail: make uses app/Db, which requires does not list"`)
  ],
  "a service that optional does not list": [
    `{ id: "mail" }, () => Effect.asVoid(Plugin.Optional(Cache))`,
    says(`"mail: make uses Plugin.Optional(app/Cache), which optional does not list"`)
  ],
  "an optional service taken as a required one": [
    `{ id: "mail", optional: [Cache] }, () => Effect.asVoid(Cache)`,
    says(`"mail: make uses app/Cache, which is optional: get it with Plugin.Optional"`)
  ],
  "a configuration of another type": [
    `{ id: "mail", config: Settings }, () => Effect.asVoid(Plugin.Config<string>())`,
    says(`"mail: make uses a Plugin.Config of another type than config decodes to, or with other fields than volatile lists"`)
  ],
  "a configuration that does not say which fields are volatile": [
    `{ id: "mail", config: Settings, volatile: ["retries"] }, () => Effect.asVoid(Plugin.Config<typeof Settings.Type>())`,
    says(`"mail: make uses a Plugin.Config of another type than config decodes to, or with other fields than volatile lists"`)
  ],
  "a service that requires does not list, in one that always fails": [
    `{ id: "mail", provides: { mailer: Mailer } }, () => Effect.andThen(Cache, Effect.fail("no"))`,
    says(`"mail: make uses app/Cache, which requires does not list"`)
  ],
  "a missing member": [
    `{ id: "mail", provides: { mailer: Mailer } }, () => Effect.succeed({ mailer: { send } })`,
    says(`"mail: make does not return app/Mailer as mailer: sent is missing"`)
  ],
  "a member of another type": [
    `{ id: "mail", provides: { mailer: Mailer } }, () => Effect.succeed({ mailer: { send: (to: number) => Effect.log(to), sent } })`,
    says(`"mail: make does not return app/Mailer as mailer: send takes other parameters"`)
  ],
  "an Effect of something else": [
    `{ id: "mail", provides: { mailer: Mailer } }, () => Effect.succeed({ mailer: { send, sent: Effect.succeed("1") } })`,
    /The types of 'mailer\.sent' are incompatible[^]*Type 'string' is not assignable to type 'number'/
  ],
  "a method whose work nobody runs": [
    `{ id: "mail", provides: { mailer: Mailer } }, () => Effect.succeed({ mailer: { send: (to: string) => Effect.sync(() => send(to)), sent } })`,
    says(`"mail: make does not return app/Mailer as mailer: send succeeds with an Effect, a Stream or a Promise that nobody waits for"`)
  ],
  "a method whose work is only sometimes there": [
    `{ id: "mail", provides: { mailer: Mailer } }, () => Effect.succeed({ mailer: { send: (to: string) => Effect.sync(() => to === "" ? undefined : send(to)), sent } })`,
    says(`"mail: make does not return app/Mailer as mailer: send succeeds with an Effect, a Stream or a Promise that nobody waits for"`)
  ],
  "a method that is a Promise": [
    `{ id: "mail", provides: { mailer: Mailer } }, () => Effect.succeed({ mailer: { send: (to: string) => Effect.sync(async () => { console.log(to) }), sent } })`,
    says(`"mail: make does not return app/Mailer as mailer: send succeeds with an Effect, a Stream or a Promise that nobody waits for"`)
  ],
  "a method that returns something else": [
    `{ id: "mail", provides: { reader: Reader } }, () => Effect.succeed({ reader: { read: (id) => id, all } })`,
    /The types returned by 'reader\.read\(\.\.\.\)' are incompatible[^]*Type 'string' is not assignable to type 'Effect</
  ],
  "a method that takes other parameters and needs a service": [
    `{ id: "mail", provides: { reader: Reader } }, () => Effect.succeed({ reader: { read: (id: number) => Effect.as(Db, String(id)), all } })`,
    says(`"mail: make does not return app/Reader as reader: read takes other parameters" | "mail: make does not return app/Reader as reader: read uses app/Db, which a method does not have: get it in make"`)
  ],
  "an optional member that does not fit": [
    `{ id: "mail", provides: { reader: Reader } }, () => Effect.succeed({ reader: { read, all, hint: 1 } })`,
    /The types of 'reader\.hint' are incompatible[^]*Type 'number' is not assignable to type 'string'/
  ],
  "a method that gets a service itself, though requires lists it": [
    `{ id: "mail", requires: [Db], provides: { reader: Reader } }, () => Effect.succeed({ reader: { read: () => Effect.map(Db, ({ url }) => url), all } })`,
    says(`"mail: make does not return app/Reader as reader: read uses app/Db, which a method does not have: get it in make"`)
  ],
  "a method that opens a scope for its caller": [
    `{ id: "mail", provides: { reader: Reader } }, () => Effect.succeed({ reader: { read: () => Effect.as(Effect.addFinalizer(() => Effect.void), ""), all } })`,
    says(`"mail: make does not return app/Reader as reader: read uses Scope.Scope, which a method does not have: acquire it in make, or for this call alone with Effect.scoped; work that goes on after the call is for Plugin.Runtime.start"`)
  ],
  "a stream that needs a service": [
    `{ id: "mail", provides: { reader: Reader } }, () => Effect.succeed({ reader: { read, all: Stream.fromEffect(Effect.map(Db, ({ url }) => url)) } })`,
    says(`"mail: make does not return app/Reader as reader: all uses app/Db, which a method does not have: get it in make"`)
  ],
  "a method with an error of its own": [
    `{ id: "mail", provides: { mailer: Mailer } }, () => Effect.succeed({ mailer: { send: () => Effect.fail(new Gone()), sent } })`,
    says(`"mail: make does not return app/Mailer as mailer: send can fail with Gone, which app/Mailer does not declare"`)
  ],
  "an error without a tag beside one that is declared": [
    `{ id: "mail", provides: { reader: Reader } }, () => Effect.succeed({ reader: { read: (id) => id ? Effect.fail(new Gone()) : Effect.fail("no"), all } })`,
    says(`"mail: make does not return app/Reader as reader: read can fail with an error without a _tag, which app/Reader does not declare"`)
  ],
  "the errors of an optional service": [
    `{ id: "mail", optional: [Db], provides: { mailer: Mailer } }, () => Effect.map(Plugin.Optional(Db), (db) => ({ mailer: { send: () => Effect.asVoid(db.use(({ url }) => Effect.log(url))), sent } }))`,
    // The compiler cuts a long type, so the last of the three is not whole.
    /^Argument of type '[^\n]*' is not assignable to parameter of type '"mail: make does not return app\/Mailer as mailer: send can fail with KeyMismatch, which app\/Mailer does not declare" \| [^\n]* send can fail with LeaseRevoked, which app\/Mailer does not declare" \| [^\n]*'\.$/
  ],
  "a missing service": [
    `{ id: "mail", provides: { mailer: Mailer, db: Db } }, () => Effect.succeed({ mailer: { send, sent } })`,
    says(`"mail: make does not return app/Db as db"`)
  ],
  "a service of another shape": [
    `{ id: "mail", provides: { mailer: Mailer, db: Db } }, () => Effect.succeed({ mailer: { send, sent }, db: { url: 1 } })`,
    /The types of 'db\.url' are incompatible[^]*Type 'number' is not assignable to type 'string'/
  ],
  "a service that provides does not name": [
    `{ id: "mail", provides: { db: Db } }, () => Effect.succeed({ mailer: { send, sent }, db: { url: "" } })`,
    says(`"mail: make returns mailer, which provides does not name"`)
  ],
  "the only service without its name": [
    `{ id: "mail", provides: { db: Db } }, () => Effect.succeed({ url: "" })`,
    says(`"mail: make returns url, which provides does not name"`)
  ],
  "nothing, where a service is due": [
    `{ id: "mail", provides: { db: Db } }, () => Effect.void`,
    says(`"mail: make does not return app/Db as db"`)
  ],
  "a forgotten provides": [
    `{ id: "mail" }, () => Effect.succeed({ mailer: { send, sent } })`,
    says(`"mail: make returns a value, but the definition has no provides"`)
  ],
  "no Effect": [
    `{ id: "mail", provides: { db: Db } }, () => ({ db: { url: "" } })`,
    says(`"mail: make is not a function that returns an Effect"`)
  ],
  "an Effect in place of the function": [
    `{ id: "mail", provides: { db: Db } }, Effect.succeed({ db: { url: "" } })`,
    says(`"mail: make is not a function that returns an Effect"`)
  ],
  "a key in place of the function": [
    `{ id: "mail", requires: [Db], provides: { db: Db } }, Db`,
    says(`"mail: make is not a function that returns an Effect"`)
  ],
  "a key that is not under a name": [
    `{ id: "mail", provides: Db }, () => Effect.succeed({ url: "" })`,
    /^Type 'typeof Db' is not assignable to type 'ServicesByName'/
  ],
  "a list of keys": [
    `{ id: "mail", provides: [Db] }, () => Effect.succeed({ db: { url: "" } })`,
    /^Type '\(typeof Db\)\[\]' is not assignable to type 'ServicesByName'/
  ],
  "a field of a service that is not there": [
    `{ id: "mail", requires: [Db] }, Effect.fn(function* () { const db = yield* Db; yield* db.typo })`,
    says(`"mail: make has a type that is not known: correct the other errors first"`), /^Property 'typo' does not exist/
  ],
  "declares without a version": [
    `{ id: "mail", declares: {} }, () => Effect.void`,
    /Property 'meta' is missing in type .* but required in type '\{ readonly declares: OwnDetails; readonly meta: Meta & \{ readonly version: string; \}; \}'/
  ],
  "a misspelt volatile field": [
    `{ id: "mail", config: Settings, volatile: ["retrys"] }, () => Effect.void`,
    `Type '"retrys"' is not assignable to type '"host" | "retries"'.`
  ],
  "a volatile field read from config": [
    `{ id: "mail", config: Settings, volatile: ["retries"] }, ({ config }) => Effect.log(config.retries)`,
    /^Property 'retries' does not exist on type 'WithoutVolatile<.*, "retries">'\.$/
  ],
  "a Layer in place of the function": [
    `{ id: "mail", provides: { db: Db } }, Layer.succeed(Db, { url: "" })`,
    says(`"mail: make is not a function that returns an Effect"`)
  ],
  "the steps of the handoff forgotten": [
    `{ id: "mail", provides: { db: Db }, handoff: { version: "1", schema: Schema.Finite } }, () => Effect.succeed({ db: { url: "" } })`,
    says(`"mail: make does not return the steps of its handoff as handoff"`)
  ],
  "one step of the handoff forgotten": [
    `{ id: "mail", handoff: { version: "1", schema: Schema.Finite } }, () => Effect.succeed({ handoff: { export: Effect.succeed(1) } })`,
    says(`"mail: make does not return the steps of its handoff as handoff: import is missing"`)
  ],
  "steps without a handoff": [
    `{ id: "mail", provides: { db: Db } }, () => Effect.succeed({ db: { url: "" }, handoff: { export: Effect.succeed(1), import: () => Effect.void } })`,
    says(`"mail: make returns handoff, which provides does not name"`)
  ],
  "a step of the handoff that uses a service": [
    `{ id: "mail", requires: [Db], handoff: { version: "1", schema: Schema.Finite } }, () => Effect.succeed({ handoff: { export: Effect.as(Db, 1), import: () => Effect.void } })`,
    says(`"mail: make does not return the steps of its handoff as handoff: export uses app/Db, which a method does not have: get it in make"`)
  ],
  "no function at all": [
    `{ id: "mail" }`,
    "Expected 2 arguments, but got 1."
  ],
  "none: a method parameter needs no type, in a value": [
    `{ id: "mail", provides: { mailer: Mailer } }, () => Effect.succeed({ mailer: { send: (to) => Effect.log(to.length), sent } })`
  ],
  "none: nor in a generator, with a configuration and among several services": [
    `{ id: "mail", requires: [Cache], provides: { mailer: Mailer, db: Db }, config: Settings }, ({ config }) => Effect.gen(function* () { yield* Cache; return { db: { url: "" }, mailer: { send: (to) => Effect.log(config.host, to.length), sent } } })`
  ]
}

/** The same where the type of a list is expected: it must not lend the definition what that leaves out. */
const INSIDE: typeof MISTAKES = {
  "in a list, a service that requires does not list": [
    `{ id: "mail" }, () => Effect.asVoid(Db)`,
    says(`"mail: make uses app/Db, which requires does not list"`)
  ],
  "in a list, a service that optional does not list": [
    `{ id: "mail" }, () => Effect.asVoid(Plugin.Optional(Db))`,
    says(`"mail: make uses Plugin.Optional(app/Db), which optional does not list"`)
  ],
  "in a list, a configuration that the definition does not have": [
    `{ id: "mail" }, () => Effect.asVoid(Plugin.Config<typeof Settings.Type>())`,
    says(`"mail: make uses a Plugin.Config of another type than config decodes to, or with other fields than volatile lists"`)
  ],
  "in a list, a volatile field that volatile does not list": [
    `{ id: "mail", config: Settings }, () => Effect.asVoid(Plugin.Config<typeof Settings.Type, "retries">())`,
    says(`"mail: make uses a Plugin.Config of another type than config decodes to, or with other fields than volatile lists"`)
  ],
  "in a list, a forgotten provides": [
    `{ id: "mail" }, () => Effect.succeed({ mailer: { send, sent } })`,
    says(`"mail: make returns a value, but the definition has no provides"`)
  ],
  "none: in a list, all is well": [
    `{ id: "mail", requires: [Cache], config: Settings }, ({ config }) => Effect.andThen(Cache, Effect.log(config.host, config.retries))`
  ]
}

const DIR = "packages/core/test/virtual"
const fileOf = (index: number) => `${DIR}/mistake${index}.ts`
/** The same `make` as `Effect.fnUntraced` makes it, if it is an arrow with an `Effect` for its body: it must be told the same. */
const asFn = (definition: string) => definition.replace(/^(\{.*?\}), (\([^)]*\)) => ([^{(].*)$/s, (_, spec: string, given: string, effect: string) => {
  const [, body] = /^Effect\.gen\(function\* \(\) \{(.*)\}\)$/s.exec(effect) ?? [], [, value] = /^Effect\.succeed\((.*)\)$/s.exec(effect) ?? []
  return `${spec}, Effect.fnUntraced(function* ${given} {${body ?? (value ? ` return ${value} ` : ` return yield* ${effect} `)}})`
})
const ALL = [
  ...Object.entries(MISTAKES).map(([mistake, [definition, ...messages]]) => ({ mistake, messages, code: `export const plugin = Plugin.define(${definition})` })),
  ...Object.entries(MISTAKES).filter(([, [definition]]) => asFn(definition) !== definition).map(([mistake, [definition, ...messages]]) =>
    ({ mistake: `with Effect.fnUntraced: ${mistake}`, messages, code: `export const plugin = Plugin.define(${asFn(definition)})` })),
  ...Object.entries(INSIDE).map(([mistake, [definition, ...messages]]) => ({ mistake, messages, code: `export const plugins: ReadonlyArray<Plugin.Any> = [Plugin.define(${definition})]` }))
]
const found = compile({
  [`${DIR}/prelude.ts`]: PRELUDE,
  ...Object.fromEntries(ALL.map(({ code }, index) => [fileOf(index),
    `import { Bridger, Pay, PayKey, untypedValue, Plugin, Db, Cache, Mailer, Reader, Shop, Gone, Settings, sent, send, read, all } from "./prelude.js"\nimport { Effect, Layer, Schema, Stream } from "effect"\nexport const used = { Bridger, Pay, PayKey, untypedValue, Plugin, Db, Cache, Mailer, Reader, Shop, Gone, Settings, sent, send, read, all, Effect, Layer, Schema, Stream }\n${code}\n`]))
})

it("nothing else is wrong with the examples", () => {
  expect(found.filter(({ file, line }) => !file.startsWith(`${DIR}/mistake`) || line !== 4)).toStrictEqual([])
})
it.each(ALL.map(({ mistake, messages }, index) => ({ mistake, messages, index })))("$mistake", ({ messages, index }) => {
  const said = found.filter(({ file }) => file === fileOf(index)).map(({ message }) => message)
  expect(said, said.join("\n")).toHaveLength(messages.length)
  messages.forEach((message, i) => typeof message === "string" ? expect(said[i]).toBe(message) : expect(said[i]).toMatch(message))
})
