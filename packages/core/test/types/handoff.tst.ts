// What the compiler must allow and refuse of a handoff (references/core behaviour 34).
import { Context, Effect, Layer, Schema } from "effect"
import { expect, test } from "tstyche"
import { type Bridger, Plugin } from "../../src/index.js"

interface CountsShape { readonly all: Effect.Effect<number> }
class Counts extends Context.Service<Counts, CountsShape>()("types/Counts") {}
class Other extends Context.Service<Other, CountsShape>()("types/Other") {}
declare const host: Bridger.Host
const schema = Schema.Struct({ total: Schema.Finite }), counts: CountsShape = { all: Effect.succeed(1) }
const out = Effect.flatMap(Counts, ({ all }) => Effect.map(all, (total) => ({ total })))
const plain = Plugin.handoff({ version: "1", schema, export: out, import: ({ total }) => { expect(total).type.toBe<number>(); return Effect.asVoid(Counts) } })

test("its steps use what the plugin provides, and nothing else", () => {
  expect(plain).type.toBe<Plugin.Handoff<Counts>>()
  const other = Plugin.handoff({ version: "1", schema, export: out, import: () => Effect.asVoid(Other) })
  expect(other).type.toBe<Plugin.Handoff<Counts | Other>>()
  const layer = () => Layer.succeed(Counts, counts)
  expect(Plugin.fromLayer).type.toBeCallableWith({ id: "p", provides: [Counts], handoff: plain }, layer)
  expect(Plugin.fromLayer).type.not.toBeCallableWith({ id: "p", provides: [Counts], handoff: other }, layer)
  expect(Plugin.fromLayer({ id: "p", provides: [Counts], handoff: plain }, layer)).type.toBeAssignableTo<Plugin.Any>()
})
test("`make` returns the steps, of the state that the form says", () => {
  const handoff = { version: "1", schema }, steps = { export: Effect.succeed({ total: 1 }), import: () => Effect.void }
  Plugin.define({ id: "p", provides: { counts: Counts }, handoff: { version: "1", schema: Schema.Struct({ total: Schema.Finite }) } }, () => Effect.succeed({ counts, handoff: { export: steps.export, import: (state) => { expect(state.total).type.toBe<number>(); return Effect.void } } }))
  Plugin.define({ id: "p", handoff }, () => Effect.succeed({ handoff: steps }))
  // @ts-expect-error p: make does not return the steps of its handoff as handoff
  Plugin.define({ id: "p", provides: { counts: Counts }, handoff }, () => Effect.succeed({ counts }))
  // @ts-expect-error p: make returns handoff, which provides does not name
  Plugin.define({ id: "p", provides: { counts: Counts } }, () => Effect.succeed({ counts, handoff: steps }))
  // @ts-expect-error import is missing
  Plugin.define({ id: "p", provides: { counts: Counts }, handoff }, () => Effect.succeed({ counts, handoff: { export: steps.export } }))
  // @ts-expect-error export uses types/Counts, which a method does not have: get it in make
  Plugin.define({ id: "p", provides: { counts: Counts }, handoff }, () => Effect.succeed({ counts, handoff: { ...steps, export: out } }))
})
test("the schema says what the state is", () => {
  expect(Plugin.handoff).type.not.toBeCallableWith({ version: "1", schema, export: Effect.succeed({ total: "1" }), import: () => Effect.void })
  expect(Plugin.handoff).type.not.toBeCallableWith({ version: "1", schema, export: out, import: (state: string) => Effect.succeed(state) })
  Plugin.handoff({ version: "2", schema, export: out, import: () => Effect.void, upgrades: { "1": (old) => { expect(old).type.toBe<Schema.Json>(); return Effect.succeed({ total: 1 }) } } })
  expect(Plugin.handoff).type.not.toBeCallableWith({ version: "2", schema, export: out, import: () => Effect.void, upgrades: { "1": () => Effect.succeed("1") } })
  // An upgrade runs before the plugin has anything, so it uses no service.
  expect(Plugin.handoff).type.not.toBeCallableWith({ version: "2", schema, export: out, import: () => Effect.void, upgrades: { "1": () => Effect.map(Counts, () => ({ total: 1 })) } })
})
test("only what `handoff` made is one", () => {
  expect<Plugin.Handoff<Counts>>().type.not.toBeAssignableFrom({ version: "1", schema, export: out, import: () => Effect.void })
})
test("only what starts a plugin anew can be cold, and be listed in `alsoOn`", () => {
  Plugin.handoff({ version: "1", schema, export: out, import: () => Effect.void, alsoOn: ["restart", "reconfigure"] })
  expect(Plugin.handoff).type.not.toBeCallableWith({ version: "1", schema, export: out, import: () => Effect.void, alsoOn: ["disable"] })
  const plugin = host.plugin("p")
  expect(plugin.restart).type.toBeCallableWith({ cold: true })
  expect(plugin.reconfigure).type.toBeCallableWith({ configFrom: "source", cold: true })
  expect(plugin.disable).type.not.toBeCallableWith({ cold: true })
  expect(plugin.retry).type.not.toBeCallableWith({ cold: true })
})
