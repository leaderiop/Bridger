// BEH-KT-001: what `definePlugin` makes is what the same plugin written with `Plugin.define` is.
import { Bridger, NextConfig, Plugin } from "@bridger/core"
import { describe, expect, it } from "@effect/vitest"
import { Context, Effect, Layer, Schema, Stream } from "effect"
import { definePlugin } from "../src/index.js"

class Db extends Context.Service<Db, { readonly url: string }>()("kit/Db") {}
class Reader extends Context.Service<Reader, { readonly read: Effect.Effect<string> }>()("kit/Reader") {}
class Writer extends Context.Service<Writer, { readonly write: (to: string) => Effect.Effect<string> }>()("kit/Writer") {}
const db = definePlugin({ id: "db", provides: { db: Db } }, () => Effect.succeed({ db: { url: "pg://a" } }))
const Settings = Schema.Struct({ table: Schema.String, max: Schema.Number })

/** What a host says of `plugin`, installed beside `db`. */
const observed = (plugin: Plugin.Any) => Effect.scoped(Effect.gen(function* () {
  const host = yield* Bridger.make()
  yield* host.install(db)
  yield* host.install(plugin)
  yield* host.awaitIdle()
  return (yield* host.snapshot).plugins.filter(({ id }) => id === plugin.id)
}))

describe("definePlugin", () => {
  it.effect("BEH-KT-001: one service, several, and none, each as with a Layer", () => Effect.gen(function* () {
    const reader = Effect.map(Db, ({ url }) => ({ read: Effect.succeed(url) }))
    const both = Effect.map(reader, (made) => ({ reader: made, writer: { write: Effect.succeed } }))
    const pairs: ReadonlyArray<readonly [Plugin.Any, Plugin.Any]> = [
      [definePlugin({ id: "p", requires: [Db], provides: { reader: Reader } }, () => Effect.map(reader, (made) => ({ reader: made }))),
        Plugin.define({ id: "p", requires: [Db], provides: [Reader], build: Layer.effect(Reader, reader) })],
      [definePlugin({ id: "p", requires: [Db], provides: { reader: Reader, writer: Writer } }, () => both),
        Plugin.define({ id: "p", requires: [Db], provides: [Reader, Writer], build: Layer.effectContext(Effect.map(both, (made) => Context.add(Context.make(Reader, made.reader), Writer, made.writer))) })],
      [definePlugin({ id: "p", requires: [Db] }, () => Effect.asVoid(Db)),
        Plugin.define({ id: "p", requires: [Db], provides: [], build: Layer.effectDiscard(Db) })],
      [definePlugin({ id: "p", provides: {} }, () => Effect.fail("disk on fire")),
        Plugin.define({ id: "p", requires: [], provides: [], build: Layer.effectDiscard(Effect.fail("disk on fire")) })]
    ]
    for (const [short, long] of pairs) {
      const { build: _short, ...mine } = short, { build: _long, ...theirs } = long
      expect(mine).toStrictEqual(theirs)
      expect(yield* observed(short)).toStrictEqual(yield* observed(long))
    }
  }))

  it("BEH-KT-001: the other fields pass through, and nothing runs", () => {
    let ran = false
    const given = {
      id: "p", requires: [Db], optional: [Writer], config: Settings, volatile: ["max"], meta: { version: "1.0.0" }, closeTimeout: "forever",
      health: { check: Effect.void, every: "1 second", timeout: "1 second", failureThreshold: 3 }
    } as const
    const { build, ...made } = definePlugin({ ...given, provides: { reader: Reader } }, () => { ran = true; return Effect.succeed({ reader: { read: Effect.succeed("") } }) })
    expect(made).toStrictEqual({ ...given, provides: [Reader] })
    expect(Layer.isLayer(build)).toBe(true)
    expect(ran).toBe(false)
  })

  it.effect("BEH-KT-001, BEH-KT-003: make gets the decoded configuration, and follows a volatile field without a restart", () => Effect.scoped(Effect.gen(function* () {
    let starts = 0, given: unknown
    const reader = definePlugin({
      id: "reader", provides: { reader: Reader }, config: Settings, volatile: ["max"]
    }, ({ config, current, changes }) => Effect.gen(function* () {
      starts += 1
      given = config
      const first = yield* Stream.runHead(changes)
      return { reader: { read: Effect.map(current, ({ max }) => `${config.table} ${max} ${first._tag}`) } }
    }))
    const host = yield* Bridger.make()
    yield* host.install(reader, { config: { table: "orders", max: 1 } })
    yield* host.awaitIdle()
    yield* host.reconfigure("reader", NextConfig.value({ table: "orders", max: 9 }))
    yield* host.awaitIdle()
    expect(yield* host.use(Reader, ({ read }) => read)).toBe("orders 9 Some")
    expect([starts, given]).toStrictEqual([1, { table: "orders" }])
  })))

  it.effect("make may acquire resources, use the runtime, and an optional service", () => Effect.scoped(Effect.gen(function* () {
    const log: Array<string> = []
    const plugin = definePlugin({
      id: "p", optional: [Db]
    }, () => Effect.gen(function* () {
      yield* Effect.acquireRelease(Effect.sync(() => log.push("open")), () => Effect.sync(() => log.push("closed")))
      yield* Plugin.Optional(Db)
      yield* (yield* Plugin.Runtime).background("work", Effect.sync(() => log.push("work")))
    }))
    const host = yield* Bridger.make()
    yield* host.install(plugin)
    yield* host.awaitIdle()
    yield* host.remove("p")
    expect(log).toStrictEqual(["open", "work", "closed"])
  })))

  it.effect("BEH-KT-001: a service that make leaves out, which only untyped code can, is reported by the host", () => Effect.gen(function* () {
    // @ts-expect-error `writer` is missing
    const plugin = definePlugin({ id: "p", provides: { reader: Reader, writer: Writer } }, () => Effect.succeed({ reader: { read: Effect.succeed("") } }))
    const [seen] = yield* observed(plugin)
    if (seen?.state !== "failed" || seen.failure.phase === "cleanup") throw new Error("the plugin should have failed")
    expect(seen.failure.code).toBe("NotProvided")
    expect(seen.failure.message).toContain("kit/Writer")
  }))

  it.effect("BEH-KT-001: it is also the code of a plugin that is installed by its manifest", () => Effect.gen(function* () {
    const code = definePlugin({ id: "p", provides: { reader: Reader }, meta: { version: "1.0.0" } }, () => Effect.succeed({ reader: { read: Effect.succeed("late") } }))
    const host = yield* Bridger.make()
    yield* host.install(Plugin.lazy({ manifest: { manifestVersion: 1, id: "p", version: "1.0.0", provides: [{ serviceId: Reader.key }], requires: [] }, load: Effect.succeed(code) }))
    expect((yield* host.snapshot).plugins).toMatchObject([{ state: "dormant" }])
    yield* host.wake({ _tag: "OnService", serviceId: Reader.key })
    yield* host.awaitIdle()
    expect(yield* host.use(Reader, ({ read }) => read)).toBe("late")
  }))
})
