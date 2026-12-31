// BEH-BR-241, 244, 246: what the compiler says of a plugin that is installed by its manifest.
import { Effect } from "effect"
import { expect, test } from "tstyche"
import { NextConfig, type Bridger, type Manifest, Plugin } from "../../src/index.js"

declare const host: Bridger.Host
declare const runtime: Plugin.RuntimeShape
/** What an `import` of a JSON file gives. */
declare const json: { manifestVersion: number; id: string; version: string; provides: Array<{ serviceId: string }>; requires: Array<{ serviceId: string; version: string; range: string; methods: Array<string> }>; activation: Array<{ _tag: string; eventId: string }> }
declare const lazy: Plugin.Lazy

test("a manifest from a file will do, and one that is no manifest will not", () => {
  expect(Plugin.lazy).type.toBeCallableWith({ manifest: json, load: Effect.never, idle: "1 minute" })
  expect(Plugin.lazy).type.not.toBeCallableWith({ manifest: { id: "a", version: "1.0.0" }, load: Effect.never })
  expect(Plugin.lazy).type.not.toBeCallableWith({ manifest: { ...json, id: 1 }, load: Effect.never })
})

test("load gives a definition", () => {
  expect(Plugin.lazy).type.not.toBeCallableWith({ manifest: json, load: Effect.succeed({ id: "a" }) })
  expect(Plugin.lazy).type.not.toBeCallableWith({ manifest: json, load: Effect.succeed(lazy) })
})

test("the host installs and replaces it, and a plugin does not mount it", () => {
  expect(host.install).type.toBeCallableWith(lazy, { config: { any: "thing" } })
  expect(host.plugin("a").replace).type.toBeCallableWith(lazy, { config: NextConfig.source, rollback: lazy })
  expect(runtime.install).type.not.toBeCallableWith(lazy)
})

test("a manifest that is written in code has the fields of the schema and no others", () => {
  expect<Manifest.PluginManifest>().type.not.toBeAssignableFrom({ manifestVersion: 1 as const, id: "a", version: "1", provides: [], requires: [], tier: 3 })
})
