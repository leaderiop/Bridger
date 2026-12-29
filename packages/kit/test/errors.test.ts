// BEH-KT-003: what the compiler says of the usual mistakes, word for word. It must be one line that names the plugin and what is wrong.
import { expect, it } from "vitest"
import { compile } from "../../../scripts/compile.js"

const PRELUDE = `
import { Plugin } from "@bridger/core"
import { Context, Effect, Schema } from "effect"
import { definePlugin } from "@bridger/kit"
class Db extends Context.Service<Db, { readonly url: string }>()("app/Db") {}
class Cache extends Context.Service<Cache, { readonly get: (key: string) => Effect.Effect<string> }>()("app/Cache") {}
class Mailer extends Context.Service<Mailer, { readonly send: (to: string) => Effect.Effect<void>; readonly sent: Effect.Effect<number> }>()("app/Mailer") {}
const Settings = Schema.Struct({ host: Schema.String, retries: Schema.Number })
const sent = Effect.succeed(1), send = (to: string) => Effect.log(to)
export { Plugin, Db, Cache, Mailer, Settings, sent, send, definePlugin }
`
const says = (type: string) => new RegExp(`^Type '.*' is not assignable to type '${type.replace(/[()|.]/g, "\\$&")}'\\.$`)

const MISTAKES: Record<string, readonly [definition: string, ...messages: ReadonlyArray<string | RegExp>]> = {
  "a service that requires does not list": [
    `{ id: "mail", requires: [Db], provides: Mailer, make: Effect.gen(function* () { yield* Db; yield* Cache; return { send, sent } }) }`,
    says(`"mail: make uses app/Cache, which requires does not list"`)
  ],
  "two of them, in a function": [
    `{ id: "mail", provides: Mailer, config: Settings, make: ({ config }) => Effect.gen(function* () { yield* Db; yield* Cache; yield* Effect.log(config.host); return { send, sent } }) }`,
    says(`"mail: make uses app/Cache, which requires does not list" | "mail: make uses app/Db, which requires does not list"`)
  ],
  "a service that optional does not list": [
    `{ id: "mail", make: Effect.asVoid(Plugin.Optional(Cache)) }`,
    says(`"mail: make uses Plugin.Optional(app/Cache), which optional does not list"`)
  ],
  "a configuration of another type": [
    `{ id: "mail", config: Settings, make: Effect.asVoid(Plugin.Config<string>()) }`,
    says(`"mail: make uses a Plugin.Config of another type than config decodes to, or with other fields than volatile lists"`)
  ],
  "a configuration that does not say which fields are volatile": [
    `{ id: "mail", config: Settings, volatile: ["retries"], make: Effect.asVoid(Plugin.Config<typeof Settings.Type>()) }`,
    says(`"mail: make uses a Plugin.Config of another type than config decodes to, or with other fields than volatile lists"`)
  ],
  "a missing member": [
    `{ id: "mail", provides: Mailer, make: Effect.succeed({ send }) }`,
    says(`"mail: make does not return app/Mailer: sent is missing"`)
  ],
  "a member of another type": [
    `{ id: "mail", provides: Mailer, make: Effect.succeed({ send: (to: number) => Effect.log(to), sent }) }`,
    says(`"mail: make does not return app/Mailer: send has another type"`)
  ],
  "a service missing from the record": [
    `{ id: "mail", provides: { mailer: Mailer, db: Db }, make: Effect.succeed({ mailer: { send, sent } }) }`,
    says(`"mail: make does not return app/Db as db"`)
  ],
  "a service of another shape in the record": [
    `{ id: "mail", provides: { mailer: Mailer, db: Db }, make: Effect.succeed({ mailer: { send, sent }, db: { url: 1 } }) }`,
    says(`"mail: make does not return app/Db as db: url has another type"`)
  ],
  "a service that the record does not name": [
    `{ id: "mail", provides: { db: Db }, make: Effect.succeed({ mailer: { send, sent }, db: { url: "" } }) }`,
    says(`"mail: make returns mailer, which provides does not name"`)
  ],
  "a forgotten provides": [
    `{ id: "mail", make: Effect.succeed({ send, sent }) }`,
    says(`"mail: make returns a value, but the definition has no provides"`)
  ],
  "no Effect": [
    `{ id: "mail", provides: Db, make: () => ({ url: "" }) }`,
    says(`"mail: make is not an Effect or a function that returns one"`)
  ],
  "a misspelt volatile field": [
    `{ id: "mail", config: Settings, volatile: ["retrys"], make: Effect.void }`,
    `Type '"retrys"' is not assignable to type '"host" | "retries"'.`
  ],
  "a volatile field read from config": [
    `{ id: "mail", config: Settings, volatile: ["retries"], make: ({ config }) => Effect.log(config.retries) }`,
    /^Property 'retries' does not exist on type 'Omit<.*, "retries">'\.$/
  ],
  // The compiler looks into a call such as `Effect.succeed(...)` before it knows `provides`.
  "a method parameter without a type, when make is an Effect": [
    `{ id: "mail", provides: Mailer, make: Effect.succeed({ send: (to) => Effect.log(to), sent }) }`,
    "Parameter 'to' implicitly has an 'any' type."
  ],
  "the same, when make is a function: nothing is wrong": [
    `{ id: "mail", provides: Mailer, config: Settings, make: ({ config }) => Effect.succeed({ send: (to) => Effect.log(config.host, to.length), sent }) }`
  ]
}

const DIR = "packages/kit/test/virtual"
const fileOf = (index: number) => `${DIR}/mistake${index}.ts`
const found = compile({
  [`${DIR}/prelude.ts`]: PRELUDE,
  ...Object.fromEntries(Object.values(MISTAKES).map(([definition], index) => [fileOf(index),
    `import { Plugin, Db, Cache, Mailer, Settings, sent, send, definePlugin } from "./prelude.js"\nimport { Effect } from "effect"\nexport const all = { Plugin, Db, Cache, Mailer, Settings, sent, send, Effect }\nexport const plugin = definePlugin(${definition})\n`]))
})

it("nothing else is wrong with the examples", () => {
  expect(found.filter(({ file, line }) => !file.startsWith(`${DIR}/mistake`) || line !== 4)).toStrictEqual([])
})
it.each(Object.entries(MISTAKES).map(([mistake, [, ...messages]], index) => ({ mistake, messages, index })))("$mistake", ({ messages, index }) => {
  const said = found.filter(({ file }) => file === fileOf(index)).map(({ message }) => message)
  expect(said, said.join("\n")).toHaveLength(messages.length)
  messages.forEach((message, i) => typeof message === "string" ? expect(said[i]).toBe(message) : expect(said[i]).toMatch(message))
})
