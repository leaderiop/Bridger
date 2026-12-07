import { describe, it, expect } from "vitest"
import { Config, ConfigProvider, Effect, Redacted, Schema, Layer, Exit, Cause } from "effect"
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem"
import * as NodePath from "@effect/platform-node/NodePath"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"

const PlatformLive = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer)
const run = <A, E>(e: Effect.Effect<A, E, any>) => Effect.runPromise(e.pipe(Effect.provide(PlatformLive)) as Effect.Effect<A, E>)
const runExit = <A, E>(e: Effect.Effect<A, E, any>) => Effect.runPromiseExit(e.pipe(Effect.provide(PlatformLive)) as Effect.Effect<A, E>)

// K8s-style secret mount: one file per key, trailing newline, nested directory per plugin
const mkMount = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "bridger-secrets-"))
  fs.writeFileSync(path.join(d, "DB_PASSWORD"), "pa55w0rd\n")
  fs.writeFileSync(path.join(d, "EMPTY"), "")
  fs.writeFileSync(path.join(d, "PORT"), "8080\n")
  fs.mkdirSync(path.join(d, "plugins", "acme"), { recursive: true })
  fs.writeFileSync(path.join(d, "plugins", "acme", "apiKey"), "k-123")
  return d
}

describe("SPK-03-07 Config", () => {
  it("SPK-03-07a: fromDir reads a secret mount; trailing newline trimmed; Config.Redacted does not leak", async () => {
    const root = mkMount()
    const out = await run(Effect.gen(function*() {
      const p = yield* ConfigProvider.fromDir({ rootPath: root })
      const pw = yield* Config.Redacted("DB_PASSWORD").parse(p)
      const port = yield* Config.Int("PORT").parse(p)
      return { pw, port }
    }))
    expect(Redacted.value(out.pw)).toBe("pa55w0rd")
    expect(String(out.pw)).toBe("<redacted>")
    expect(out.port).toBe(8080)
  })

  it("SPK-03-07b: nested path -> subdirectory (Config.nested / path)", async () => {
    const root = mkMount()
    const key = await run(Effect.gen(function*() {
      const p = yield* ConfigProvider.fromDir({ rootPath: root })
      return yield* Config.Redacted("apiKey").pipe(Config.nested("acme"), Config.nested("plugins")).parse(p)
    }))
    expect(Redacted.value(key)).toBe("k-123")
  })

  it("SPK-03-07c: empty file = absent by default (preserveEmptyStrings false); preserved when asked", async () => {
    const root = mkMount()
    const r = await run(Effect.gen(function*() {
      const p = yield* ConfigProvider.fromDir({ rootPath: root })
      const p2 = yield* ConfigProvider.fromDir({ rootPath: root, preserveEmptyStrings: true })
      const a = yield* Config.String("EMPTY").pipe(Config.withDefault("DEFAULT")).parse(p)
      const b = yield* Config.String("EMPTY").pipe(Config.withDefault("DEFAULT")).parse(p2)
      return { a, b }
    }))
    expect(r).toEqual({ a: "DEFAULT", b: "" })
  })

  it("SPK-03-07d: fromEnv nested + constantCase: plugin.db.hostName <- PLUGIN_DB_HOST_NAME", async () => {
    const env = { PLUGIN_DB_HOST_NAME: "h", PLUGIN_DB_PORT: "5432", "PLUGIN__X": "1" }
    const provider = ConfigProvider.fromEnv({ env }).pipe(ConfigProvider.constantCase)
    const cfg = Config.all({ host: Config.String("hostName"), port: Config.Int("port") }).pipe(Config.nested("db"), Config.nested("plugin"))
    expect(await Effect.runPromise(cfg.parse(provider))).toEqual({ host: "h", port: 5432 })
  })

  it("SPK-03-07e: fromEnv splits names on a single '_' to build a tree, so Config.schema(Struct) at 'DB' reads DB_HOST/DB_PORT; a '__' delimiter is NOT special", async () => {
    const provider = ConfigProvider.fromEnv({ env: { DB_HOST: "h", DB_PORT: "5432" } })
    const cfg = Config.schema(Schema.Struct({ host: Schema.String, port: Schema.NumberFromString }), "DB")
    // keys are case-sensitive: lower-case struct keys do not find DB_HOST without constantCase
    expect(Exit.isFailure(await Effect.runPromiseExit(cfg.parse(provider)))).toBe(true)
    expect(await Effect.runPromise(cfg.parse(ConfigProvider.constantCase(provider)))).toEqual({ host: "h", port: 5432 })
    // '__' is not a delimiter: DB__HOST becomes path ["DB","","HOST"], not found under DB.HOST
    const dbl = ConfigProvider.fromEnv({ env: { DB__HOST: "h", DB__PORT: "1" } })
    expect(Exit.isFailure(await Effect.runPromiseExit(cfg.parse(ConfigProvider.constantCase(dbl))))).toBe(true)
  })

  it("SPK-03-07f: orElse vs withDefault: withDefault only on ABSENT; invalid value still fails; orElse swallows ANY error incl. invalid", async () => {
    const bad = ConfigProvider.fromUnknown({ PORT: "not-a-number" })
    const missing = ConfigProvider.fromUnknown({})
    const wd = Config.Int("PORT").pipe(Config.withDefault(3000))
    const oe = Config.Int("PORT").pipe(Config.orElse(() => Config.succeed(3000)))
    expect(Exit.isFailure(await Effect.runPromiseExit(wd.parse(bad)))).toBe(true)
    expect(await Effect.runPromise(wd.parse(missing))).toBe(3000)
    expect(await Effect.runPromise(oe.parse(bad))).toBe(3000) // typo silently becomes the default
    expect(await Effect.runPromise(oe.parse(missing))).toBe(3000)
  })

  it("SPK-03-07g: empty env string is treated as ABSENT by default in fromEnv (withDefault kicks in); preserveEmptyStrings keeps it", async () => {
    const env = { NAME: "" }
    const a = await Effect.runPromise(Config.String("NAME").pipe(Config.withDefault("dflt")).parse(ConfigProvider.fromEnv({ env })))
    const b = await Effect.runPromise(Config.String("NAME").pipe(Config.withDefault("dflt")).parse(ConfigProvider.fromEnv({ env, preserveEmptyStrings: true })))
    expect(a).toBe("dflt")
    expect(b).toBe("")
  })

  it("SPK-03-07h: layered providers: env overrides mount (ConfigProvider.orElse), secrets still Redacted", async () => {
    const root = mkMount()
    const r = await run(Effect.gen(function*() {
      const mount = yield* ConfigProvider.fromDir({ rootPath: root })
      const env = ConfigProvider.fromEnv({ env: { DB_PASSWORD: "from-env" } })
      const layered = ConfigProvider.orElse(env, mount)
      const pw = yield* Config.Redacted("DB_PASSWORD").parse(layered)
      const port = yield* Config.Int("PORT").parse(layered)
      return { pw: Redacted.value(pw), port }
    }))
    expect(r).toEqual({ pw: "from-env", port: 8080 })
  })

  it("SPK-03-07i: missing required secret yields a ConfigError naming the path; error text does not contain the value", async () => {
    const root = mkMount()
    const e = await runExit(Effect.gen(function*() {
      const p = yield* ConfigProvider.fromDir({ rootPath: root })
      return yield* Config.Redacted("NOPE").parse(p)
    }))
    expect(Exit.isFailure(e)).toBe(true)
    expect(Cause.pretty((e as any).cause)).toContain("NOPE")
  })

  it("SPK-03-07j: invalid Redacted-from-config failure message does not echo the secret", async () => {
    const provider = ConfigProvider.fromUnknown({ KEY: "topsecretvalue" })
    const cfg = Config.schema(Schema.RedactedFromValue(Schema.String.check(Schema.isMinLength(99))), "KEY")
    const e = await Effect.runPromiseExit(cfg.parse(provider))
    expect(Exit.isFailure(e)).toBe(true)
    expect(Cause.pretty((e as any).cause)).not.toContain("topsecretvalue")
  })

  it("SPK-03-07k: Config provided as a Layer-level service: ConfigProvider.layer swaps the provider for a whole program", async () => {
    const prog = Config.String("A") // a Config is itself an Effect
    const v = await Effect.runPromise(prog.pipe(Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ A: "x" })))))
    expect(v).toBe("x")
  })
})
