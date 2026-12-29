// BEH-BR-004: what the compiler says of the usual mistakes, word for word. It must be one line that names the plugin and what is wrong.
import { expect, it } from "vitest"
import { compile } from "../../../scripts/compile.js"

const PRELUDE = `
import { Plugin } from "@bridger/core"
import { Context, Effect, Schema } from "effect"
class Db extends Context.Service<Db, { readonly url: string }>()("app/Db") {}
class Cache extends Context.Service<Cache, { readonly get: (key: string) => Effect.Effect<string> }>()("app/Cache") {}
class Mailer extends Context.Service<Mailer, { readonly send: (to: string) => Effect.Effect<void>; readonly sent: Effect.Effect<number> }>()("app/Mailer") {}
const Settings = Schema.Struct({ host: Schema.String, retries: Schema.Number })
const sent = Effect.succeed(1), send = (to: string) => Effect.log(to)
export { Plugin, Db, Cache, Mailer, Settings, sent, send }
`
const says = (type: string) => new RegExp(`^Argument of type '[^\n]*' is not assignable to parameter of type '${type.replace(/[()|.]/g, "\\$&")}'\\.$`)

const MISTAKES: Record<string, readonly [definition: string, ...messages: ReadonlyArray<string | RegExp>]> = {
  "a service that requires does not list": [
    `{ id: "mail", requires: [Db], provides: { mailer: Mailer } }, () => Effect.gen(function* () { yield* Db; yield* Cache; return { mailer: { send, sent } } })`,
    says(`"mail: make uses app/Cache, which requires does not list"`)
  ],
  "two of them": [
    `{ id: "mail", provides: { mailer: Mailer }, config: Settings }, ({ config }) => Effect.gen(function* () { yield* Db; yield* Cache; yield* Effect.log(config.host); return { mailer: { send, sent } } })`,
    says(`"mail: make uses app/Cache, which requires does not list" | "mail: make uses app/Db, which requires does not list"`)
  ],
  "a service that optional does not list": [
    `{ id: "mail" }, () => Effect.asVoid(Plugin.Optional(Cache))`,
    says(`"mail: make uses Plugin.Optional(app/Cache), which optional does not list"`)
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
    says(`"mail: make does not return app/Mailer as mailer: send has another type"`)
  ],
  "a missing service": [
    `{ id: "mail", provides: { mailer: Mailer, db: Db } }, () => Effect.succeed({ mailer: { send, sent } })`,
    says(`"mail: make does not return app/Db as db"`)
  ],
  "a service of another shape": [
    `{ id: "mail", provides: { mailer: Mailer, db: Db } }, () => Effect.succeed({ mailer: { send, sent }, db: { url: 1 } })`,
    says(`"mail: make does not return app/Db as db: url has another type"`)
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
    /^Type 'typeof Db' is not assignable to type 'Readonly<Record<string, Key<unknown, unknown>>>'/
  ],
  "a misspelt volatile field": [
    `{ id: "mail", config: Settings, volatile: ["retrys"] }, () => Effect.void`,
    `Type '"retrys"' is not assignable to type '"host" | "retries"'.`
  ],
  "a volatile field read from config": [
    `{ id: "mail", config: Settings, volatile: ["retries"] }, ({ config }) => Effect.log(config.retries)`,
    /^Property 'retries' does not exist on type 'Omit<.*, "retries">'\.$/
  ],
  "a Layer in place of the function": [
    `{ id: "mail", provides: { db: Db } }, Layer.succeed(Db, { url: "" })`,
    says(`"mail: make is not a function that returns an Effect"`)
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
const ALL = [
  ...Object.entries(MISTAKES).map(([mistake, [definition, ...messages]]) => ({ mistake, messages, code: `export const plugin = Plugin.define(${definition})` })),
  ...Object.entries(INSIDE).map(([mistake, [definition, ...messages]]) => ({ mistake, messages, code: `export const plugins: ReadonlyArray<Plugin.Any> = [Plugin.define(${definition})]` }))
]
const found = compile({
  [`${DIR}/prelude.ts`]: PRELUDE,
  ...Object.fromEntries(ALL.map(({ code }, index) => [fileOf(index),
    `import { Plugin, Db, Cache, Mailer, Settings, sent, send } from "./prelude.js"\nimport { Effect, Layer } from "effect"\nexport const all = { Plugin, Db, Cache, Mailer, Settings, sent, send, Effect, Layer }\n${code}\n`]))
})

it("nothing else is wrong with the examples", () => {
  expect(found.filter(({ file, line }) => !file.startsWith(`${DIR}/mistake`) || line !== 4)).toStrictEqual([])
})
it.each(ALL.map(({ mistake, messages }, index) => ({ mistake, messages, index })))("$mistake", ({ messages, index }) => {
  const said = found.filter(({ file }) => file === fileOf(index)).map(({ message }) => message)
  expect(said, said.join("\n")).toHaveLength(messages.length)
  messages.forEach((message, i) => typeof message === "string" ? expect(said[i]).toBe(message) : expect(said[i]).toMatch(message))
})
